import { assetUrl, soundSlotOf, type SoundSlot, type SoundSlotId } from '../../assets/manifest.ts';
import { VOLUME_CHANNELS, type VolumeChannel } from '../../state/settings-store.ts';
import {
  BUS_TRIM,
  CATEGORY_RULES,
  DUCK_ATTACK_SECONDS,
  DUCK_RELEASE_SECONDS,
  MASTER_LIMITER,
  MAX_ONE_SHOTS,
  OUTPUT_TRIM_DB,
  SFX_LIMITER,
  admit,
  categoryGain,
  categoryOf,
  dbToGain,
  deliveredSlot,
  duckGain,
  limiterMakeupDb,
  type LimiterSettings,
  type SoundCategory,
} from './audio-mix.ts';
import { BufferCache } from './buffer-cache.ts';
import { channelGain, isAudible, type Volumes } from './mixing.ts';
import {
  SLOT_DUCK,
  duckGainAt,
  duckSchedule,
  liveDucks,
  slotGain,
  type BedDuck,
  type TimedDuck,
} from './reward-mix.ts';
import { synthBuffer, type SynthSound } from './reward-synth.ts';
import { playableFiles } from './slots.ts';
import { RoundRobin, jitterOf } from './variation.ts';

export { MAX_ONE_SHOTS } from './audio-mix.ts';

/**
 * The audio engine (PRD 16, audio v2). The graph of every channel (music, SFX, ambience, voice):
 *
 * `volume` (slider squared, times the bus trim) -> `duck` (down while a character speaks) ->
 * `bed` (music and ambience down under a moment: the cast, a find, a sting; `reward-mix.ts`) ->
 * `filter` (the occlusion low-pass of `acoustics.ts`) -> `master` (the master slider) -> the
 * output trim -> a limiter -> the listener. The effects channel has its own limiter after its
 * filter, so loud crashes can come close to the ceiling without clipping. Each channel also sends
 * from its duck stage into the reverb input, which `acoustics.ts` fills with the room of the
 * place. One-shots play at their category's gain over the bus (`audio-mix.ts`) times their
 * slot's own gain (`SLOT_GAIN_DB` of `reward-mix.ts`), and a sting ducks the bed as it plays.
 *
 * One-shots keep within their slot's voices and cooldown and their category's voices and
 * priority (`audio-mix.ts`), take their files round-robin with a small random pitch and level
 * (`variation.ts`), and may sound at a place in the world. Looping beds crossfade by group, and
 * one spoken line at a time sounds on the voice channel. It uses the Web Audio API only, so it is
 * tested with a fake context.
 *
 * - A slot the manifest has not marked available plays nothing and requests nothing.
 * - A muted channel plays nothing, and its files are neither fetched nor decoded until it is
 *   turned up again; its loops come back then.
 * - Each file is fetched and decoded once; a file that fails stays silent without an error.
 */

/** How long the music and ambience of two places overlap. */
export const SCENE_FADE_SECONDS = 2.5;
/** How fast a cue loop (bubbles, the reel) comes and goes. */
export const CUE_FADE_SECONDS = 0.3;
/** How fast a volume change takes effect: smooth enough not to click. */
export const VOLUME_TIME_CONSTANT = 0.05;
/** A one shot that took longer to load than this is dropped: it would answer nothing. */
export const STALE_ONE_SHOT_SECONDS = 1.5;
/** How fast a one-shot that gives way to a newer one fades out. */
export const STEAL_FADE_SECONDS = 0.04;
/** The master slider when the engine starts without one. */
export const DEFAULT_MASTER = 0.8;

/**
 * Groups of loops that are set together: the beds of the place, the cues of actions, and the
 * body (the player's wading, the vehicle's roof in the rain, the winding throw).
 */
export type LoopGroup = 'scene' | 'cue' | 'body';
export const LOOP_GROUPS = ['scene', 'cue', 'body'] as const satisfies readonly LoopGroup[];

const FADE_SECONDS: Readonly<Record<LoopGroup, number>> = {
  scene: SCENE_FADE_SECONDS,
  cue: CUE_FADE_SECONDS,
  body: CUE_FADE_SECONDS,
};

/** A point in the world, in meters. */
export interface WorldPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface PlayOptions {
  /** Seconds to wait before it plays. */
  readonly delay?: number | undefined;
  /** Loudness of this one play, 0 to 1 (a light knock against a hard crash). Default 1. */
  readonly gain?: number | undefined;
  /** Where in the world it sounds; without it, the sound is heard as the player's own. */
  readonly at?: WorldPoint | undefined;
  /** Meters up to which a positional sound plays at full level. Default 6. */
  readonly refDistance?: number | undefined;
  /**
   * A hero sound (the splash of the magnet): the share of its level it keeps however far away it
   * is, 0 to 1. With it, the level falls in a straight line from `refDistance` to `maxDistance`
   * down to this share and stays there, instead of falling on without end.
   */
  readonly floor?: number | undefined;
  /** Meters at which a hero sound reaches its `floor`. Default 40. */
  readonly maxDistance?: number | undefined;
  /** A low-pass in hertz for this play (a sound behind a wall). */
  readonly lowpass?: number | undefined;
  /** A pitch on top of the random variation, 1 as recorded. */
  readonly rate?: number | undefined;
}

/** One start of a one-shot, for the debug state. */
export interface PlayedSound {
  readonly id: string;
  /** Seconds on the audio clock. */
  readonly at: number;
  /** The gain of this play before its channel: the asked level, the variation, the category. */
  readonly gain: number;
}

/** A sound that is sounding now, for the debug state and the F3 overlay. */
export interface ActiveVoice {
  readonly id: string;
  readonly category: SoundCategory | 'loop';
  readonly gain: number;
}

/** What the engine did lately, for development checks (`window.__deepPullAudio`). */
export interface AudioDebugState {
  /** The latest one-shots and spoken lines that started, newest last. */
  readonly played: readonly PlayedSound[];
  /** The spoken line sounding now, if any. */
  readonly speaking: string | undefined;
  /** The loops wanted per group. */
  readonly loops: Readonly<Record<LoopGroup, readonly string[]>>;
  /** The one-shots sounding now. */
  readonly shots: readonly ActiveVoice[];
  /** The gain of each channel after its slider, trim, and duck, and the master's. */
  readonly buses: Readonly<Record<VolumeChannel | 'master', number>>;
  /** The gain from the master to the speakers while the limiters rest (the output trim). */
  readonly outputTrim: number;
  readonly ducking: boolean;
  /** The gain of the bed (music and ambience) under the ducks of moments now, 0 to 1. */
  readonly bed: number;
}

/** How a synthesized one-shot plays (`playSynth`). */
export interface SynthPlayOptions extends PlayOptions {
  /** The variant of the sound (`SYNTH_VARIANTS`). Default 0. */
  readonly variant?: number | undefined;
  /** The channel it sounds on. Default the effects. */
  readonly channel?: VolumeChannel | undefined;
}

/** The channels a moment ducks: the bed under the action. */
export const BED_CHANNELS = ['music', 'ambience'] as const satisfies readonly VolumeChannel[];

/** Entries the debug log keeps. */
const DEBUG_LOG_SIZE = 40;

export interface AudioEngine {
  /** Takes new channel volumes from the settings. */
  readonly setVolumes: (volumes: Volumes) => void;
  /** Takes the master volume from the settings, 0 to 1. */
  readonly setMaster: (volume: number) => void;
  /** Plays one take of a slot once. */
  readonly play: (id: SoundSlotId, options?: PlayOptions) => void;
  /**
   * Plays a sound made in the browser once (`reward-synth.ts`), named `synth-<sound>` in the
   * debug log. It keeps to the global cap of one-shots but to no slot or category limits.
   */
  readonly playSynth: (sound: SynthSound, options?: SynthPlayOptions) => void;
  /**
   * Ducks the bed (music and ambience, the rain included) under a moment, `delay` seconds from
   * now. Ducks that overlap keep the deepest level at each moment, then the bed comes back
   * smoothly.
   */
  readonly duckBed: (duck: BedDuck, delay?: number) => void;
  /**
   * Sets the loops of a group. Loops that are new fade in, loops that are gone fade out, so a
   * new place crossfades with the old one.
   */
  readonly setLoops: (group: LoopGroup, ids: readonly SoundSlotId[]) => void;
  /** The decoded file of a slot (one take), or undefined when it must stay silent. */
  readonly bufferOf: (id: SoundSlotId, take?: number) => Promise<AudioBuffer | undefined>;
  /** The takes a slot may play now: 0 while it is missing or its channel is muted. */
  readonly takesOf: (id: SoundSlotId) => number;
  /** True when the slot's files were delivered (whatever the volumes). */
  readonly delivered: (id: SoundSlotId) => boolean;
  /**
   * Speaks one line on the voice channel, cutting off the line before. Resolves with the length
   * of the recording in seconds once it starts, or undefined when it stays silent (no file, a
   * muted channel, a failed load, or a newer line asked for in the meantime).
   */
  readonly speak: (path: string, lineId: string) => Promise<number | undefined>;
  /** Stops the spoken line, if one sounds. */
  readonly hush: () => void;
  /** What played lately (development checks). */
  readonly debugState: () => AudioDebugState;
  /** One-shots sounding now. */
  readonly shotCount: () => number;
  /** The input of a channel's mix (after its slider and trim), for positional sounds. */
  readonly output: (channel: VolumeChannel) => AudioNode;
  /** The occlusion filter of a channel, when the browser has one (`acoustics.ts`). */
  readonly filter: (channel: VolumeChannel) => BiquadFilterNode | undefined;
  /** The send of a channel into the reverb, a gain (`acoustics.ts` sets it). */
  readonly reverbSend: (channel: VolumeChannel) => GainNode;
  /** Where the reverb's input collects the sends, and where its output returns. */
  readonly reverbIn: GainNode;
  readonly reverbOut: GainNode;
  readonly isAudible: (channel: VolumeChannel) => boolean;
  /** True while a character speaks: the other channels are ducked. */
  readonly isDucking: () => boolean;
  /** Stops everything and disconnects the engine. */
  readonly dispose: () => void;
}

export interface EngineDeps {
  readonly context: BaseAudioContext;
  /** Where the mix ends: the input of the listener (`SpatialListener.input`). */
  readonly destination: AudioNode;
  readonly volumes: Volumes;
  /** The master slider, 0 to 1. */
  readonly master?: number;
  /** Fetches and decodes a file by its path in the manifest. */
  readonly load?: (path: string) => Promise<AudioBuffer>;
  /** The slot of an id. The manifest in the game, fakes in tests. */
  readonly slotOf?: (id: SoundSlotId) => SoundSlot;
  readonly random?: () => number;
}

interface LoopVoice {
  readonly id: SoundSlotId;
  readonly group: LoopGroup;
  readonly channel: VolumeChannel;
  readonly gain: GainNode;
  source: AudioBufferSourceNode | undefined;
  stopping: boolean;
}

interface Shot {
  readonly id: SoundSlotId;
  readonly category: SoundCategory;
  readonly priority: number;
  readonly startedAt: number;
  readonly level: number;
  source: AudioBufferSourceNode | undefined;
  gain: GainNode | undefined;
  stolen: boolean;
}

interface Channel {
  readonly volume: GainNode;
  readonly duck: GainNode;
  /** Down under the ducks of moments (music and ambience only). */
  readonly bed: GainNode;
  readonly filter: BiquadFilterNode | undefined;
  readonly send: GainNode;
}

/** Fetches a file below the base of the site and decodes it. */
function fetchAndDecode(context: BaseAudioContext): (path: string) => Promise<AudioBuffer> {
  return async (path) => {
    const response = await fetch(assetUrl(path));
    if (!response.ok) throw new Error(`The sound ${path} answered ${response.status}.`);
    return context.decodeAudioData(await response.arrayBuffer());
  };
}

/** Moves a gain to `target` along a straight line over `seconds`, from where it is now. */
function rampTo(context: BaseAudioContext, gain: GainNode, target: number, seconds: number): void {
  const now = context.currentTime;
  const param = gain.gain;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(target, now + seconds);
}

/** The context's node factories that a fake or an old browser may lack. */
interface OptionalFactories {
  readonly createBiquadFilter?: () => BiquadFilterNode;
  readonly createDynamicsCompressor?: () => DynamicsCompressorNode;
  readonly createPanner?: () => PannerNode;
}

export function createAudioEngine(deps: EngineDeps): AudioEngine {
  const { context, destination } = deps;
  const factories = context as unknown as OptionalFactories;
  const random = deps.random ?? Math.random;
  const slotOf = deps.slotOf ?? soundSlotOf;
  const delivered = (id: SoundSlotId): boolean => slotOf(id).available;
  const load = deps.load ?? fetchAndDecode(context);
  let volumes = deps.volumes;
  let masterVolume = deps.master ?? DEFAULT_MASTER;
  let disposed = false;
  let speaking = false;
  let voiceShots = 0;

  const busGain = (name: VolumeChannel): number => channelGain(volumes[name]) * BUS_TRIM[name];

  // The channels are created first, so their volume gains are the context's first four.
  const volumeNodes = VOLUME_CHANNELS.map((name) => {
    const node = context.createGain();
    node.gain.value = busGain(name);
    return node;
  });
  const master = context.createGain();
  master.gain.value = channelGain(masterVolume);
  const outputTrim = context.createGain();
  outputTrim.gain.value = dbToGain(OUTPUT_TRIM_DB);
  master.connect(outputTrim);
  /** Nodes of the limiters, to disconnect on dispose. */
  const limiterNodes: AudioNode[] = [];
  /**
   * A limiter from `input` to `output`, with the browser's make-up gain taken back after it;
   * a straight connection where the context has no compressor (tests, old browsers).
   */
  const limit = (input: AudioNode, output: AudioNode, settings: LimiterSettings): void => {
    const limiter = factories.createDynamicsCompressor?.call(context);
    if (limiter === undefined) {
      input.connect(output);
      return;
    }
    limiter.threshold.value = settings.thresholdDb;
    limiter.knee.value = 0;
    limiter.ratio.value = settings.ratio;
    limiter.attack.value = settings.attack;
    limiter.release.value = settings.release;
    const makeup = context.createGain();
    makeup.gain.value = dbToGain(-limiterMakeupDb(settings));
    input.connect(limiter);
    limiter.connect(makeup);
    makeup.connect(output);
    limiterNodes.push(limiter, makeup);
  };
  limit(outputTrim, destination, MASTER_LIMITER);
  const reverbIn = context.createGain();
  const reverbOut = context.createGain();
  reverbOut.connect(master);

  const channels = {} as Record<VolumeChannel, Channel>;
  VOLUME_CHANNELS.forEach((name, index) => {
    const volume = volumeNodes[index];
    if (volume === undefined) return;
    const duck = context.createGain();
    volume.connect(duck);
    const bed = context.createGain();
    duck.connect(bed);
    const filter = name === 'voice' ? undefined : factories.createBiquadFilter?.call(context);
    const last: AudioNode = filter ?? bed;
    if (filter !== undefined) {
      filter.type = 'lowpass';
      filter.frequency.value = 20_000;
      filter.Q.value = 0.5;
      bed.connect(filter);
    }
    if (name === 'sfx') limit(last, master, SFX_LIMITER);
    else last.connect(master);
    const send = context.createGain();
    send.gain.value = 0;
    bed.connect(send);
    send.connect(reverbIn);
    channels[name] = { volume, duck, bed, filter, send };
  });

  const buffers = new BufferCache(load);
  const robins = new Map<SoundSlotId, RoundRobin>();
  const wanted: Record<LoopGroup, readonly SoundSlotId[]> = { scene: [], cue: [], body: [] };
  const voices = new Set<LoopVoice>();
  const shots = new Set<Shot>();
  /** Copies of each slot sounding or loading now, and when each slot last started. */
  const sounding = new Map<SoundSlotId, number>();
  const lastStart = new Map<SoundSlotId, number>();
  const played: PlayedSound[] = [];
  const note = (id: string, gain: number): void => {
    played.push({ id, at: context.currentTime, gain });
    if (played.length > DEBUG_LOG_SIZE) played.shift();
  };
  let speech:
    { source: AudioBufferSourceNode | undefined; lineId: string; token: number } | undefined;
  let speechToken = 0;

  /**
   * Each file on first use; a file that failed stays failed for this visit and is not asked
   * again. The least recently used decoded files go past `DECODED_AUDIO_CAP_BYTES`.
   */
  const bufferAt = (path: string): Promise<AudioBuffer | undefined> => buffers.get(path);

  /** The file of a slot to play now (round-robin), or undefined when it must stay silent. */
  const chooseFile = (id: SoundSlotId): string | undefined => {
    const files = playableFiles(slotOf(id), volumes);
    if (files.length === 0) return undefined;
    let robin = robins.get(id);
    if (robin === undefined) {
      robin = new RoundRobin(random);
      robins.set(id, robin);
    }
    return files[robin.take(files.length)];
  };

  const audible = (name: VolumeChannel): boolean => isAudible(volumes[name]);

  /** Ducks the other channels while a character speaks, and lets them go after. */
  const updateDuck = (): void => {
    const now = speech?.source !== undefined || voiceShots > 0;
    if (now === speaking || disposed) return;
    speaking = now;
    for (const name of VOLUME_CHANNELS) {
      const param = channels[name].duck.gain;
      param.cancelScheduledValues(context.currentTime);
      param.setTargetAtTime(
        duckGain(name, speaking),
        context.currentTime,
        (speaking ? DUCK_ATTACK_SECONDS : DUCK_RELEASE_SECONDS) / 3,
      );
    }
  };

  /** The ducks of moments shaping the bed now (`reward-mix.ts`). */
  let ducks: TimedDuck[] = [];
  const duckBed = (duck: BedDuck, delay = 0): void => {
    if (disposed) return;
    const now = context.currentTime;
    ducks = liveDucks(ducks, now);
    ducks.push({ ...duck, start: now + Math.max(0, delay) });
    const current = duckGainAt(ducks, now);
    const points = duckSchedule(ducks, now);
    for (const name of BED_CHANNELS) {
      const param = channels[name].bed.gain;
      param.cancelScheduledValues(now);
      param.setValueAtTime(current, now);
      for (const point of points) param.linearRampToValueAtTime(point.gain, point.time);
    }
  };

  /**
   * A panner for a sound at a place in the world after `tail`, or `tail` itself where the
   * context has none or the sound has no place.
   */
  const placeAt = (
    tail: AudioNode,
    options: PlayOptions,
  ): { tail: AudioNode; panner: PannerNode | undefined } => {
    if (options.at === undefined) return { tail, panner: undefined };
    const panner = factories.createPanner?.call(context);
    if (panner === undefined) return { tail, panner: undefined };
    panner.panningModel = 'equalpower';
    panner.refDistance = options.refDistance ?? 6;
    if (options.floor === undefined) {
      panner.distanceModel = 'inverse';
      panner.maxDistance = 500;
      panner.rolloffFactor = 1;
    } else {
      // Web Audio's linear model: 1 - rolloff * (d - ref) / (max - ref), held at `max`.
      panner.distanceModel = 'linear';
      panner.maxDistance = Math.max(panner.refDistance + 1, options.maxDistance ?? 40);
      panner.rolloffFactor = 1 - Math.min(1, Math.max(0, options.floor));
    }
    panner.positionX.value = options.at.x;
    panner.positionY.value = options.at.y;
    panner.positionZ.value = options.at.z;
    tail.connect(panner);
    return { tail: panner, panner };
  };

  /** Synthesized one-shots sounding now. */
  const synths = new Set<AudioBufferSourceNode>();

  const playSynth = (sound: SynthSound, options: SynthPlayOptions = {}): void => {
    if (disposed) return;
    const channel = options.channel ?? 'sfx';
    const level = Math.max(0, options.gain ?? 1);
    if (level <= 0 || !audible(channel)) return;
    if (shots.size + synths.size >= MAX_ONE_SHOTS) return;
    const buffer = synthBuffer(context, sound, options.variant ?? 0);
    if (buffer === undefined) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = options.rate ?? 1;
    const gain = context.createGain();
    gain.gain.value = level;
    source.connect(gain);
    const placed = placeAt(gain, options);
    placed.tail.connect(channels[channel].volume);
    synths.add(source);
    source.onended = () => {
      synths.delete(source);
      source.disconnect();
      gain.disconnect();
      placed.panner?.disconnect();
    };
    source.start(context.currentTime + Math.max(0, options.delay ?? 0));
    note(`synth-${sound}`, level);
  };

  const stopShot = (shot: Shot, fade: number): void => {
    shot.stolen = true;
    const { source, gain } = shot;
    if (source === undefined) return;
    if (gain !== undefined) rampTo(context, gain, 0, fade);
    try {
      source.stop(context.currentTime + fade);
    } catch {
      // Already ended.
    }
  };

  const play = (wanted: SoundSlotId, options: PlayOptions = {}): void => {
    if (disposed) return;
    const id = deliveredSlot(wanted, delivered);
    const slot = slotOf(id);
    const asked = Math.min(1, Math.max(0, options.gain ?? 1));
    if (asked <= 0) return;
    // The slot's own limits: copies at once, and the least time between two starts.
    const now = context.currentTime + Math.max(0, options.delay ?? 0);
    const copies = sounding.get(id) ?? 0;
    if (copies >= slot.voices) return;
    const last = lastStart.get(id);
    if (last !== undefined && now - last < slot.cooldown) return;
    const path = chooseFile(id);
    if (path === undefined) return;
    // The category's limits and the global cap (`audio-mix.ts`).
    const category = categoryOf(id);
    const rule = CATEGORY_RULES[category];
    const decision = admit(category, [...shots]);
    if (decision.kind === 'drop') return;
    if (decision.kind === 'steal') {
      stopShot(decision.victim, STEAL_FADE_SECONDS);
      shots.delete(decision.victim);
    }
    const jitter = jitterOf(rule, random);
    const level = asked * jitter.level * categoryGain(category) * slotGain(id);
    const shot: Shot = {
      id,
      category,
      priority: rule.priority,
      startedAt: now,
      level,
      source: undefined,
      gain: undefined,
      stolen: false,
    };
    shots.add(shot);
    const requestedAt = context.currentTime;
    sounding.set(id, copies + 1);
    lastStart.set(id, now);
    const isVoice = slot.channel === 'voice';
    let counted = false;
    const done = (): void => {
      shots.delete(shot);
      sounding.set(id, Math.max(0, (sounding.get(id) ?? 1) - 1));
      if (counted) {
        voiceShots = Math.max(0, voiceShots - 1);
        updateDuck();
      }
    };
    void bufferAt(path).then((buffer) => {
      const late = context.currentTime - requestedAt;
      if (
        buffer === undefined ||
        disposed ||
        shot.stolen ||
        !audible(slot.channel) ||
        late > STALE_ONE_SHOT_SECONDS
      ) {
        done();
        return;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = jitter.rate * (options.rate ?? 1);
      const gain = context.createGain();
      gain.gain.value = level;
      source.connect(gain);
      let tail: AudioNode = gain;
      let filter: BiquadFilterNode | undefined;
      if (options.lowpass !== undefined) {
        filter = factories.createBiquadFilter?.call(context);
        if (filter !== undefined) {
          filter.type = 'lowpass';
          filter.frequency.value = options.lowpass;
          tail.connect(filter);
          tail = filter;
        }
      }
      const placed = placeAt(tail, options);
      const panner = placed.panner;
      tail = placed.tail;
      tail.connect(channels[slot.channel].volume);
      shot.source = source;
      shot.gain = gain;
      if (isVoice) {
        counted = true;
        voiceShots += 1;
        updateDuck();
      }
      source.onended = () => {
        done();
        source.disconnect();
        gain.disconnect();
        filter?.disconnect();
        panner?.disconnect();
      };
      const startIn = Math.max(0, (options.delay ?? 0) - late);
      source.start(context.currentTime + startIn);
      note(id, level);
      // A sting holds the bed down while it rings (`SLOT_DUCK`).
      const duck = SLOT_DUCK[id];
      if (duck !== undefined) duckBed(duck, startIn);
    });
  };

  const hush = (): void => {
    speechToken += 1;
    const current = speech;
    speech = undefined;
    if (current?.source !== undefined) {
      try {
        current.source.stop();
      } catch {
        // Already ended.
      }
      current.source.disconnect();
    }
    updateDuck();
  };

  const isDisposed = (): boolean => disposed;
  const speechOf = (token: number): boolean => speech?.token === token;

  const speak = async (path: string, lineId: string): Promise<number | undefined> => {
    hush();
    if (disposed || !audible('voice')) return undefined;
    const token = speechToken;
    speech = { source: undefined, lineId, token };
    // Read through functions: the load awaits, and a hush, a mute, or a dispose may come first.
    const wantedNow = (): boolean => token === speechToken && !isDisposed() && audible('voice');
    const forget = (): void => {
      if (speechOf(token)) speech = undefined;
      updateDuck();
    };
    const buffer = await bufferAt(path);
    if (buffer === undefined || !wantedNow()) {
      forget();
      return undefined;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(channels.voice.volume);
    source.onended = () => {
      source.disconnect();
      forget();
    };
    speech = { source, lineId, token };
    source.start(context.currentTime);
    updateDuck();
    note(lineId, 1);
    return buffer.duration;
  };

  const release = (voice: LoopVoice): void => {
    voice.source?.disconnect();
    voice.gain.disconnect();
    voices.delete(voice);
  };

  const fadeOut = (voice: LoopVoice, seconds: number): void => {
    voice.stopping = true;
    const { source } = voice;
    if (source === undefined) {
      release(voice);
      return;
    }
    rampTo(context, voice.gain, 0, seconds);
    source.onended = () => {
      release(voice);
    };
    source.stop(context.currentTime + seconds);
  };

  const startLoop = (group: LoopGroup, id: SoundSlotId): void => {
    const slot = slotOf(id);
    const path = chooseFile(id);
    if (path === undefined) return;
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(channels[slot.channel].volume);
    const voice: LoopVoice = {
      id,
      group,
      channel: slot.channel,
      gain,
      source: undefined,
      stopping: false,
    };
    voices.add(voice);
    void bufferAt(path).then((buffer) => {
      // A voice whose file failed stays as a silent placeholder, so it is not tried again
      // while it is wanted.
      if (voice.stopping || disposed || buffer === undefined) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      // Loops start at a random point, so a bed never sounds restarted.
      source.start(context.currentTime, buffer.duration > 0 ? random() * buffer.duration : 0);
      voice.source = source;
      rampTo(context, gain, 1, FADE_SECONDS[group]);
    });
  };

  /** Brings the playing loops in line with the wanted ones and the channel volumes. */
  const reconcile = (): void => {
    if (disposed) return;
    for (const voice of [...voices]) {
      if (voice.stopping) continue;
      if (!wanted[voice.group].includes(voice.id) || !audible(voice.channel)) {
        fadeOut(voice, FADE_SECONDS[voice.group]);
      }
    }
    for (const group of LOOP_GROUPS) {
      for (const id of wanted[group]) {
        const live = [...voices].some(
          (voice) => voice.group === group && voice.id === id && !voice.stopping,
        );
        if (!live && audible(slotOf(id).channel)) startLoop(group, id);
      }
    }
  };

  return {
    setVolumes(next) {
      if (disposed) return;
      volumes = next;
      for (const name of VOLUME_CHANNELS) {
        channels[name].volume.gain.setTargetAtTime(
          busGain(name),
          context.currentTime,
          VOLUME_TIME_CONSTANT,
        );
      }
      if (!audible('voice')) hush();
      reconcile();
    },
    setMaster(next) {
      if (disposed) return;
      masterVolume = next;
      master.gain.setTargetAtTime(channelGain(next), context.currentTime, VOLUME_TIME_CONSTANT);
    },
    play,
    playSynth,
    duckBed,
    speak,
    hush,
    debugState: () => ({
      played: [...played],
      speaking: speech?.lineId,
      loops: { scene: [...wanted.scene], cue: [...wanted.cue], body: [...wanted.body] },
      shots: [...shots].map((shot) => ({ id: shot.id, category: shot.category, gain: shot.level })),
      buses: {
        music: busGain('music') * duckGain('music', speaking),
        sfx: busGain('sfx') * duckGain('sfx', speaking),
        ambience: busGain('ambience') * duckGain('ambience', speaking),
        voice: busGain('voice'),
        master: channelGain(masterVolume),
      },
      outputTrim: dbToGain(OUTPUT_TRIM_DB),
      ducking: speaking,
      bed: duckGainAt(ducks, context.currentTime),
    }),
    shotCount: () => shots.size,
    setLoops(group, ids) {
      wanted[group] = [...new Set(ids)];
      reconcile();
    },
    bufferOf(wanted, take) {
      const id = deliveredSlot(wanted, delivered);
      const files = playableFiles(slotOf(id), volumes);
      if (files.length === 0) return Promise.resolve(undefined);
      const path = take === undefined ? chooseFile(id) : files[take % files.length];
      return path === undefined ? Promise.resolve(undefined) : bufferAt(path);
    },
    takesOf: (id) => playableFiles(slotOf(id), volumes).length,
    delivered,
    output: (name) => channels[name].volume,
    filter: (name) => channels[name].filter,
    reverbSend: (name) => channels[name].send,
    reverbIn,
    reverbOut,
    isAudible: audible,
    isDucking: () => speaking,
    dispose() {
      if (disposed) return;
      hush();
      disposed = true;
      for (const voice of [...voices]) {
        try {
          voice.source?.stop();
        } catch {
          // Already stopped.
        }
        release(voice);
      }
      for (const shot of [...shots]) stopShot(shot, 0);
      shots.clear();
      for (const source of [...synths]) {
        try {
          source.stop();
        } catch {
          // Already ended.
        }
        source.disconnect();
      }
      synths.clear();
      for (const name of VOLUME_CHANNELS) {
        const channel = channels[name];
        channel.volume.disconnect();
        channel.duck.disconnect();
        channel.bed.disconnect();
        channel.filter?.disconnect();
        channel.send.disconnect();
      }
      reverbIn.disconnect();
      reverbOut.disconnect();
      master.disconnect();
      outputTrim.disconnect();
      for (const node of limiterNodes) node.disconnect();
    },
  };
}
