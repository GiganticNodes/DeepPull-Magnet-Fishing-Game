import { soundSlotOf, type SoundSlotId } from '../../assets/manifest.ts';
import { deliveredSlot } from './audio-mix.ts';
import type { AudioEngine } from './engine.ts';

/**
 * A continuous sound steered every frame (audio v2): an engine layer, a tire loop, a skid, a
 * traffic car's engine, a bed of frogs by the water. Its level and pitch follow the game each
 * frame, but the audio thread hears of a change only when it is large enough to matter, so a
 * frame costs a few comparisons and no allocation. A voice that stays silent for
 * `PAUSE_SECONDS` stops its source (a silent source still costs the audio thread) and starts
 * again at a random point once it is heard. A slot whose file is a one-shot (its own, or the
 * older one-shot standing in for a loop not delivered yet) loops its middle part, its end
 * crossfaded into its start so the seam is not heard (a sustain loop): a continuous sound works
 * with either kind of file. A missing file keeps the voice silent, or plays the voice's
 * synthesized stand-in when it has one; nothing is logged.
 */

/** A level below this is silence. */
export const SILENT_LEVEL = 0.001;
/** Seconds of silence after which the source stops. */
export const PAUSE_SECONDS = 1;
/** Level changes smaller than this share are not sent to the audio thread. */
export const LEVEL_STEP = 0.02;
/** Pitch changes smaller than this are not sent. */
export const RATE_STEP = 0.004;
/** How smoothly the audio thread follows a change, seconds (time constant). */
export const SMOOTHING_SECONDS = 0.05;
/** The part of a one-shot file a sustain loop repeats. */
export const SUSTAIN_FROM = 0.2;
export const SUSTAIN_TO = 0.85;
/** The crossfade of a sustain loop's end into its start, seconds (at most a third of it). */
export const SUSTAIN_CROSSFADE_SECONDS = 0.12;

/** The sustain loops already built, per decoded file. */
const sustained = new WeakMap<AudioBuffer, AudioBuffer>();

/**
 * The middle of a one-shot as a seamless loop: the part from `SUSTAIN_FROM` to `SUSTAIN_TO`,
 * whose last `SUSTAIN_CROSSFADE_SECONDS` are faded with equal power into its first ones, so the
 * loop's end flows into its start. Built once per file. Undefined where the context cannot make
 * buffers (the source then loops the raw middle).
 */
export function sustainLoop(
  context: BaseAudioContext,
  buffer: AudioBuffer,
): AudioBuffer | undefined {
  const cached = sustained.get(buffer);
  if (cached !== undefined) return cached;
  const make = (context as { createBuffer?: BaseAudioContext['createBuffer'] }).createBuffer;
  if (make === undefined || typeof buffer.getChannelData !== 'function') return undefined;
  const rate = buffer.sampleRate;
  const from = Math.floor(buffer.length * SUSTAIN_FROM);
  const to = Math.floor(buffer.length * SUSTAIN_TO);
  const fade = Math.min(Math.floor(SUSTAIN_CROSSFADE_SECONDS * rate), Math.floor((to - from) / 3));
  const length = to - from - fade;
  if (length <= 0 || fade <= 0) return undefined;
  const loop = make.call(context, buffer.numberOfChannels, length, rate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const source = buffer.getChannelData(channel);
    const target = loop.getChannelData(channel);
    for (let index = 0; index < length; index += 1) target[index] = source[from + index] ?? 0;
    // The tail beyond the loop fades in over its head, which fades out the same way.
    for (let index = 0; index < fade; index += 1) {
      const t = (index + 0.5) / fade;
      const head = target[index] ?? 0;
      const tail = source[from + length + index] ?? 0;
      target[index] = head * Math.sin((t * Math.PI) / 2) + tail * Math.cos((t * Math.PI) / 2);
    }
  }
  sustained.set(buffer, loop);
  return loop;
}

/** What every live voice reports for the debug state. */
export interface LoopReport {
  readonly id: string;
  readonly level: number;
  readonly rate: number;
  /** The fixed gain of the bus the voice feeds before its channel (an engine bus), 1 for none. */
  readonly trim: number;
}

/** Every voice that sounds now, for the debug state and the F3 overlay. */
const live = new Set<LoopVoice>();

/** The voices sounding now. */
export function liveLoops(): readonly LoopReport[] {
  const reports: LoopReport[] = [];
  for (const voice of live) {
    reports.push({ id: voice.id, level: voice.level, rate: voice.rate, trim: voice.trim });
  }
  return reports;
}

/** How many continuous voices sound now (no allocation). */
export function liveLoopCount(): number {
  return live.size;
}

export interface LoopVoiceOptions {
  /** Where the voice ends; its slot's channel when not given. */
  readonly output?: AudioNode;
  /** One take of the slot (a traffic car keeps its own engine). */
  readonly take?: number;
  /** Random numbers in [0, 1) for the start offset; `Math.random` when not given. */
  readonly random?: () => number;
  /** The fixed gain of the bus `output` leads into, for the debug report. Default 1. */
  readonly trim?: number;
  /**
   * A synthesized loop that plays while the slot's files (and their fallback) are missing, made
   * once on first use: the brake pads' friction noise before its recording is delivered.
   */
  readonly standIn?: (context: BaseAudioContext) => AudioBuffer | undefined;
}

export class LoopVoice {
  readonly id: SoundSlotId;
  /** The level last asked for, 0 to 1. */
  level = 0;
  /** The pitch last asked for, 1 as recorded. */
  rate = 1;
  /** The fixed gain of the bus it feeds (debug report). */
  readonly trim: number;

  private readonly engine: AudioEngine;
  private readonly context: BaseAudioContext;
  private readonly gain: GainNode;
  private readonly random: () => number;
  private readonly take: number | undefined;
  private readonly standIn: ((context: BaseAudioContext) => AudioBuffer | undefined) | undefined;
  private source: AudioBufferSourceNode | undefined;
  private loading = false;
  private sentLevel = 0;
  private sentRate = 1;
  private silentFor = 0;
  private disposed = false;
  private failed = false;

  constructor(
    engine: AudioEngine,
    context: BaseAudioContext,
    id: SoundSlotId,
    options: LoopVoiceOptions = {},
  ) {
    this.engine = engine;
    this.context = context;
    this.id = id;
    this.random = options.random ?? Math.random;
    this.take = options.take;
    this.standIn = options.standIn;
    this.trim = options.trim ?? 1;
    this.gain = context.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(options.output ?? engine.output(soundSlotOf(id).channel));
  }

  /** True while the source plays. */
  get sounding(): boolean {
    return this.source !== undefined;
  }

  /**
   * Steers the voice: `level` 0 to 1 and `rate` (1 as recorded), `dt` seconds since the last
   * call. Call every frame; it sends to the audio thread only what changed enough.
   */
  set(level: number, rate: number, dt: number): void {
    if (this.disposed) return;
    const wanted = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
    const pitch = Number.isFinite(rate) && rate > 0 ? rate : 1;
    this.level = wanted;
    this.rate = pitch;
    if (wanted <= SILENT_LEVEL) {
      this.silentFor += dt;
      if (this.sentLevel > 0) this.send(0);
      if (this.source !== undefined && this.silentFor >= PAUSE_SECONDS) this.stopSource();
      return;
    }
    this.silentFor = 0;
    if (this.source === undefined) {
      this.start();
      return;
    }
    const step = Math.max(LEVEL_STEP * this.sentLevel, SILENT_LEVEL);
    if (Math.abs(wanted - this.sentLevel) >= step) this.send(wanted);
    if (Math.abs(pitch - this.sentRate) >= RATE_STEP) {
      this.sentRate = pitch;
      this.source.playbackRate.setTargetAtTime(pitch, this.context.currentTime, SMOOTHING_SECONDS);
    }
  }

  /** Stops the voice for good. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopSource();
    this.gain.disconnect();
  }

  private send(level: number): void {
    this.sentLevel = level;
    this.gain.gain.setTargetAtTime(level, this.context.currentTime, SMOOTHING_SECONDS);
  }

  private start(): void {
    if (this.loading || this.failed || !this.engine.isAudible(soundSlotOf(this.id).channel)) return;
    this.loading = true;
    void this.engine.bufferOf(this.id, this.take).then((found) => {
      this.loading = false;
      if (this.disposed) return;
      // The slot that really plays: the voice's own, or the older one standing in for it.
      const playing = deliveredSlot(this.id, (id) => this.engine.delivered(id));
      const synthesized = found === undefined ? this.standIn?.(this.context) : undefined;
      const buffer = found ?? synthesized;
      if (buffer === undefined) {
        // A missing file stays silent for this visit; a muted channel is tried again later.
        this.failed = this.engine.isAudible(soundSlotOf(this.id).channel);
        return;
      }
      if (this.source !== undefined || this.level <= SILENT_LEVEL) return;
      const source = this.context.createBufferSource();
      source.loop = true;
      const oneShot = synthesized === undefined && !soundSlotOf(playing).loop;
      const sustain =
        oneShot && buffer.duration > 0.4 ? sustainLoop(this.context, buffer) : undefined;
      source.buffer = sustain ?? buffer;
      const duration = buffer.duration;
      if (oneShot && sustain === undefined && duration > 0.4) {
        source.loopStart = duration * SUSTAIN_FROM;
        source.loopEnd = duration * SUSTAIN_TO;
      }
      source.playbackRate.value = this.rate;
      this.sentRate = this.rate;
      source.connect(this.gain);
      const length = (sustain ?? buffer).duration;
      const offset = length > 0 ? this.random() * length * 0.8 : 0;
      source.start(this.context.currentTime, offset);
      this.source = source;
      live.add(this);
      this.send(this.level);
    });
  }

  private stopSource(): void {
    const { source } = this;
    if (source === undefined) return;
    this.source = undefined;
    live.delete(this);
    this.sentLevel = 0;
    try {
      source.stop();
    } catch {
      // Already stopped.
    }
    source.disconnect();
  }
}

/**
 * Quiets every live voice at once (the world stopped drawing frames: a pause, the museum, a
 * hidden canvas). Each is asked for silence as if `seconds` had passed, so its source stops
 * after `PAUSE_SECONDS` of calls; its owner steers it again when frames come back.
 */
export function hushLiveLoops(seconds: number): void {
  for (const voice of [...live]) voice.set(0, voice.rate, seconds);
}

/** Forgets every live voice (tests). */
export function resetLiveLoops(): void {
  live.clear();
}
