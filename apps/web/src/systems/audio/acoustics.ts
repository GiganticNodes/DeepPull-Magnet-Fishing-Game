import type { VolumeChannel } from '../../state/settings-store.ts';
import type { AudioEngine } from './engine.ts';

/**
 * The rooms of the world (audio v2, section A 7 and 8): a reverb for the place the listener is
 * in (a shop or the workshop, the museum's hall, under the Bridge Creek bridge, the Quarry
 * Lake's cliffs, Town's streets; none in the open), and the outdoor buses that the world's
 * positional sounds (traffic, nature) pass through, muffled by a low-pass while the player is
 * indoors. The reverb's impulse responses are generated once per room (decaying noise, with
 * the cliffs' late echoes), so no file is needed. Changing rooms crossfades two convolvers; in
 * the open the reverb is taken off the graph and costs nothing.
 */

export type ReverbZone = 'open' | 'town' | 'interior' | 'museum' | 'bridge' | 'quarry';

export interface Room {
  /** Seconds the tail takes to fall 60 dB. */
  readonly seconds: number;
  /** The send of each channel into the reverb. */
  readonly send: Readonly<Record<VolumeChannel, number>>;
  /** Late discrete echoes off far walls, seconds (the quarry's cliffs). */
  readonly echoes: readonly number[];
  /** How dark the tail is: 0 bright to 1 dull. */
  readonly damping: number;
}

const NO_SEND = { music: 0, sfx: 0, ambience: 0, voice: 0 } as const;

export const ROOMS: Readonly<Record<ReverbZone, Room>> = {
  open: { seconds: 0, send: NO_SEND, echoes: [], damping: 0 },
  town: {
    seconds: 0.5,
    send: { music: 0, sfx: 0.07, ambience: 0, voice: 0.04 },
    echoes: [],
    damping: 0.5,
  },
  interior: {
    seconds: 0.7,
    send: { music: 0, sfx: 0.22, ambience: 0.05, voice: 0.12 },
    echoes: [],
    damping: 0.55,
  },
  museum: {
    seconds: 1.8,
    send: { music: 0.05, sfx: 0.3, ambience: 0.08, voice: 0.18 },
    echoes: [],
    damping: 0.35,
  },
  bridge: {
    seconds: 1.1,
    send: { music: 0, sfx: 0.35, ambience: 0.15, voice: 0.2 },
    echoes: [0.045],
    damping: 0.4,
  },
  quarry: {
    seconds: 2.2,
    send: { music: 0, sfx: 0.22, ambience: 0.08, voice: 0.12 },
    echoes: [0.16, 0.27, 0.41],
    damping: 0.3,
  },
};

export interface ZoneInput {
  /** The counter open: a shop, the workshop, or the museum are indoors. */
  readonly panel: string | undefined;
  /** The area the player is heard in (`heard-place.ts`): 0 Town, 4 Quarry Lake, `road`. */
  readonly area: number | 'road';
  /** True in the creek under the Bridge Creek bridge. */
  readonly underBridge: boolean;
}

/** Quarry Lake: its cut cliffs echo. */
const QUARRY_LAKE = 4;

/** The room of where the player is. Pure. */
export function reverbZoneOf(input: ZoneInput): ReverbZone {
  if (input.panel === 'museum') return 'museum';
  if (input.panel === 'merchant' || input.panel === 'workshop') return 'interior';
  if (input.underBridge) return 'bridge';
  if (input.area === QUARRY_LAKE) return 'quarry';
  if (input.area === 0) return 'town';
  return 'open';
}

/** True when the player stands inside a building. */
export function isIndoorZone(zone: ReverbZone): boolean {
  return zone === 'interior' || zone === 'museum';
}

/**
 * One channel of an impulse response: noise falling 60 dB over `room.seconds`, darker toward
 * its end, with the room's late echoes. `random` gives numbers in [0, 1).
 */
export function impulseChannel(
  room: Room,
  sampleRate: number,
  random: () => number,
  out: Float32Array,
): Float32Array {
  const decay = 6.9 / Math.max(0.05, room.seconds);
  let smooth = 0;
  for (let index = 0; index < out.length; index += 1) {
    const time = index / sampleRate;
    const envelope = Math.exp(-decay * time);
    // A one-pole low-pass that closes as the tail goes on: walls eat the highs first.
    const close = Math.min(0.95, room.damping * (0.3 + time / Math.max(0.05, room.seconds)));
    smooth = smooth * close + (random() * 2 - 1) * (1 - close);
    out[index] = smooth * envelope;
  }
  for (const echo of room.echoes) {
    const at = Math.round(echo * sampleRate);
    const strength = 0.5 * Math.exp(-decay * echo * 0.5);
    for (let index = 0; index < 64 && at + index < out.length; index += 1) {
      out[at + index] = (out[at + index] ?? 0) + strength * (random() * 2 - 1) * (1 - index / 64);
    }
  }
  return out;
}

/** Seconds a room change takes. */
export const ROOM_FADE_SECONDS = 0.5;
/** The low-pass of the outdoor world heard from inside, Hz, and its level. */
export const INDOOR_HZ = 650;
export const INDOOR_LEVEL = 0.45;

interface Slot {
  readonly convolver: ConvolverNode;
  readonly gain: GainNode;
  zone: ReverbZone;
  connected: boolean;
}

interface Factories {
  readonly createConvolver?: () => ConvolverNode;
  readonly createBiquadFilter?: () => BiquadFilterNode;
  readonly createBuffer?: (channels: number, length: number, rate: number) => AudioBuffer;
}

/** An outdoor bus: a gain and an optional low-pass in front of an engine channel. */
export interface OutdoorBus {
  readonly input: GainNode;
  readonly filter: BiquadFilterNode | undefined;
}

export class Acoustics {
  zone: ReverbZone = 'open';
  indoors = false;
  /** The buses of the world's positional sounds. */
  readonly outdoorSfx: OutdoorBus;
  readonly outdoorAmbience: OutdoorBus;

  private readonly engine: AudioEngine;
  private readonly context: BaseAudioContext;
  private readonly slots: Slot[] = [];
  private active = 0;
  private readonly impulses = new Map<ReverbZone, AudioBuffer>();
  private readonly random: () => number;
  private releaseAt = 0;

  constructor(engine: AudioEngine, context: BaseAudioContext, random: () => number = Math.random) {
    this.engine = engine;
    this.context = context;
    this.random = random;
    const factories = context as unknown as Factories;
    this.outdoorSfx = this.bus('sfx');
    this.outdoorAmbience = this.bus('ambience');
    const createConvolver = factories.createConvolver;
    if (createConvolver !== undefined) {
      for (let index = 0; index < 2; index += 1) {
        const convolver = createConvolver.call(context);
        convolver.normalize = true;
        const gain = context.createGain();
        gain.gain.value = 0;
        convolver.connect(gain);
        gain.connect(engine.reverbOut);
        this.slots.push({ convolver, gain, zone: 'open', connected: false });
      }
    }
  }

  /** Moves to a room and sets indoors; call when either may have changed (cheap when not). */
  update(zone: ReverbZone): void {
    const indoors = isIndoorZone(zone);
    if (indoors !== this.indoors) {
      this.indoors = indoors;
      this.muffle(this.outdoorSfx, indoors);
      this.muffle(this.outdoorAmbience, indoors);
    }
    const now = this.context.currentTime;
    if (zone === this.zone) {
      // A room left for the open drops off the graph once its tail has faded.
      if (zone === 'open' && this.releaseAt > 0 && now >= this.releaseAt) {
        this.releaseAt = 0;
        for (const slot of this.slots) this.disconnect(slot);
      }
      return;
    }
    this.zone = zone;
    const room = ROOMS[zone];
    for (const channel of ['music', 'sfx', 'ambience', 'voice'] as const) {
      this.engine
        .reverbSend(channel)
        .gain.setTargetAtTime(room.send[channel], now, ROOM_FADE_SECONDS / 3);
    }
    const current = this.slots[this.active];
    if (current !== undefined) current.gain.gain.setTargetAtTime(0, now, ROOM_FADE_SECONDS / 3);
    if (zone === 'open') {
      this.releaseAt = now + ROOM_FADE_SECONDS + 3;
      return;
    }
    this.releaseAt = 0;
    const next = this.slots[1 - this.active];
    if (next === undefined) return;
    this.active = 1 - this.active;
    if (next.zone !== zone) {
      next.convolver.buffer = this.impulseOf(zone) ?? null;
      next.zone = zone;
    }
    if (!next.connected) {
      this.engine.reverbIn.connect(next.convolver);
      next.connected = true;
    }
    next.gain.gain.setTargetAtTime(1, now, ROOM_FADE_SECONDS / 3);
  }

  dispose(): void {
    for (const slot of this.slots) {
      this.disconnect(slot);
      slot.gain.disconnect();
    }
    this.outdoorSfx.input.disconnect();
    this.outdoorSfx.filter?.disconnect();
    this.outdoorAmbience.input.disconnect();
    this.outdoorAmbience.filter?.disconnect();
  }

  private bus(channel: 'sfx' | 'ambience'): OutdoorBus {
    const input = this.context.createGain();
    const filter = (this.context as unknown as Factories).createBiquadFilter?.call(this.context);
    if (filter !== undefined) {
      filter.type = 'lowpass';
      filter.frequency.value = 20_000;
      filter.Q.value = 0.5;
      input.connect(filter);
      filter.connect(this.engine.output(channel));
    } else {
      input.connect(this.engine.output(channel));
    }
    return { input, filter };
  }

  private muffle(bus: OutdoorBus, indoors: boolean): void {
    const now = this.context.currentTime;
    bus.input.gain.setTargetAtTime(indoors ? INDOOR_LEVEL : 1, now, 0.15);
    bus.filter?.frequency.setTargetAtTime(indoors ? INDOOR_HZ : 20_000, now, 0.15);
  }

  private disconnect(slot: Slot): void {
    if (!slot.connected) return;
    slot.connected = false;
    try {
      this.engine.reverbIn.disconnect(slot.convolver);
    } catch {
      // Already apart.
    }
  }

  private impulseOf(zone: ReverbZone): AudioBuffer | undefined {
    const cached = this.impulses.get(zone);
    if (cached !== undefined) return cached;
    const create = (this.context as unknown as Factories).createBuffer;
    if (create === undefined) return undefined;
    const room = ROOMS[zone];
    const rate = this.context.sampleRate;
    const length = Math.max(1, Math.round(Math.min(2.5, room.seconds) * rate));
    const buffer = create.call(this.context, 2, length, rate);
    for (let channel = 0; channel < 2; channel += 1) {
      impulseChannel(room, rate, this.random, buffer.getChannelData(channel));
    }
    this.impulses.set(zone, buffer);
    return buffer;
  }
}
