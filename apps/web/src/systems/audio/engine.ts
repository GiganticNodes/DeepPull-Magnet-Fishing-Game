import { assetUrl, soundSlotOf, type SoundSlot, type SoundSlotId } from '../../assets/manifest.ts';
import { VOLUME_CHANNELS, type VolumeChannel } from '../../state/settings-store.ts';
import { channelGain, isAudible, type Volumes } from './mixing.ts';
import { pickVariation, playableFiles } from './slots.ts';

/**
 * The audio engine (PRD 16): three channel gains (music, SFX, ambience) fed by the settings
 * volumes, one shot sounds, and looping beds that crossfade. It uses the Web Audio API only, so
 * it is tested with a fake context; the world canvas hands it the page's shared context and the
 * input of the listener (`spatial.ts`).
 *
 * - A slot the manifest has not marked available plays nothing and requests nothing.
 * - A muted channel plays nothing, and its files are neither fetched nor decoded until it is
 *   turned up again; its loops come back then.
 * - Each file is fetched and decoded once.
 */

/** How long the music and ambience of two places overlap. */
export const SCENE_FADE_SECONDS = 2.5;
/** How fast a cue loop (bubbles, the reel) comes and goes. */
export const CUE_FADE_SECONDS = 0.3;
/** How fast a volume change takes effect: smooth enough not to click. */
export const VOLUME_TIME_CONSTANT = 0.05;
/** One shots playing or loading at once; more are dropped, so a burst never piles up. */
export const MAX_ONE_SHOTS = 12;
/** A one shot that took longer to load than this is dropped: it would answer nothing. */
export const STALE_ONE_SHOT_SECONDS = 1.5;

/** Groups of loops that are set together: the beds of the place, and the cues of actions. */
export type LoopGroup = 'scene' | 'cue';
export const LOOP_GROUPS = ['scene', 'cue'] as const satisfies readonly LoopGroup[];

const FADE_SECONDS: Readonly<Record<LoopGroup, number>> = {
  scene: SCENE_FADE_SECONDS,
  cue: CUE_FADE_SECONDS,
};

export interface PlayOptions {
  /** Seconds to wait before it plays. */
  readonly delay?: number;
}

export interface AudioEngine {
  /** Takes new channel volumes from the settings. */
  readonly setVolumes: (volumes: Volumes) => void;
  /** Plays one variation of a slot once. */
  readonly play: (id: SoundSlotId, options?: PlayOptions) => void;
  /**
   * Sets the loops of a group. Loops that are new fade in, loops that are gone fade out, so a
   * new place crossfades with the old one.
   */
  readonly setLoops: (group: LoopGroup, ids: readonly SoundSlotId[]) => void;
  /** The decoded file of a slot for a positional sound, or undefined when it must stay silent. */
  readonly bufferOf: (id: SoundSlotId) => Promise<AudioBuffer | undefined>;
  /** The gain node of a channel, for positional sounds to connect to. */
  readonly output: (channel: VolumeChannel) => AudioNode;
  readonly isAudible: (channel: VolumeChannel) => boolean;
  /** Stops everything and disconnects the engine. */
  readonly dispose: () => void;
}

export interface EngineDeps {
  readonly context: BaseAudioContext;
  /** Where the channels end: the input of the listener (`SpatialListener.input`). */
  readonly destination: AudioNode;
  readonly volumes: Volumes;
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

export function createAudioEngine(deps: EngineDeps): AudioEngine {
  const { context, destination } = deps;
  const random = deps.random ?? Math.random;
  const slotOf = deps.slotOf ?? soundSlotOf;
  const load = deps.load ?? fetchAndDecode(context);
  let volumes = deps.volumes;
  let disposed = false;

  const channel = (name: VolumeChannel): GainNode => {
    const node = context.createGain();
    node.gain.value = channelGain(volumes[name]);
    node.connect(destination);
    return node;
  };
  const channels: Readonly<Record<VolumeChannel, GainNode>> = {
    music: channel('music'),
    sfx: channel('sfx'),
    ambience: channel('ambience'),
  };

  const buffers = new Map<string, Promise<AudioBuffer | undefined>>();
  const lastVariation = new Map<SoundSlotId, number>();
  const wanted: Record<LoopGroup, readonly SoundSlotId[]> = { scene: [], cue: [] };
  const voices = new Set<LoopVoice>();
  let oneShots = 0;

  /** Each file once; a file that failed stays failed for this visit and is not asked again. */
  const bufferAt = (path: string): Promise<AudioBuffer | undefined> => {
    let buffer = buffers.get(path);
    if (buffer === undefined) {
      buffer = load(path).catch(() => undefined);
      buffers.set(path, buffer);
    }
    return buffer;
  };

  /** The file of a slot to play now, or undefined when the slot must stay silent. */
  const chooseFile = (id: SoundSlotId): string | undefined => {
    const files = playableFiles(slotOf(id), volumes);
    if (files.length === 0) return undefined;
    const index = pickVariation(files.length, lastVariation.get(id), random);
    lastVariation.set(id, index);
    return files[index];
  };

  const audible = (name: VolumeChannel): boolean => isAudible(volumes[name]);

  const play = (id: SoundSlotId, options: PlayOptions = {}): void => {
    if (disposed || oneShots >= MAX_ONE_SHOTS) return;
    const slot = slotOf(id);
    const path = chooseFile(id);
    if (path === undefined) return;
    const requestedAt = context.currentTime;
    oneShots += 1;
    void bufferAt(path).then((buffer) => {
      const late = context.currentTime - requestedAt;
      if (
        buffer === undefined ||
        disposed ||
        !audible(slot.channel) ||
        late > STALE_ONE_SHOT_SECONDS
      ) {
        oneShots -= 1;
        return;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(channels[slot.channel]);
      source.onended = () => {
        oneShots -= 1;
        source.disconnect();
      };
      source.start(context.currentTime + Math.max(0, (options.delay ?? 0) - late));
    });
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
    gain.connect(channels[slot.channel]);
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
        channels[name].gain.setTargetAtTime(
          channelGain(next[name]),
          context.currentTime,
          VOLUME_TIME_CONSTANT,
        );
      }
      reconcile();
    },
    play,
    setLoops(group, ids) {
      wanted[group] = [...new Set(ids)];
      reconcile();
    },
    bufferOf(id) {
      const path = chooseFile(id);
      return path === undefined ? Promise.resolve(undefined) : bufferAt(path);
    },
    output: (name) => channels[name],
    isAudible: audible,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const voice of [...voices]) {
        try {
          voice.source?.stop();
        } catch {
          // Already stopped.
        }
        release(voice);
      }
      for (const node of Object.values(channels)) node.disconnect();
    },
  };
}
