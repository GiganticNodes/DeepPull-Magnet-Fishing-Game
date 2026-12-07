import type { ToolClass } from '@deeppull/game-data';

import type { SoundSlotId } from '../../assets/manifest.ts';
import type { CastView } from '../fishing-flow.ts';
import { castStage, type CastProgress, type RigStage } from '../fishing/rig-stage.ts';
import { releaseSeconds } from '../fishing/throw-motion.ts';
import { outcomeCue } from './cues.ts';
import type { AudioEngine } from './engine.ts';
import { LoopVoice } from './loop-voice.ts';

/**
 * The magnet's way out, down, and back up, heard as the rig shows it (audio v2): the rope swings
 * or the crane creaks as the throw goes, the line whizzes while the magnet flies, it splashes by
 * its size where it lands and bubbles as it sinks, thunks on the bed as the line tightens, the
 * cable creaks under strain while the reel, the winch, or the crane brings it in, and the find
 * drips and rattles in the hand. Each sound starts with the stage of the rig timeline
 * (`systems/fishing/rig-stage.ts`), so it matches what the screen shows instead of the
 * transaction's bookkeeping.
 *
 * The result's sounds (`outcomeCue`) play when the rig shows the result: the timeline reaches
 * its result stages only once the player's own result is decrypted, so nothing here can tell
 * more than the screen. Pure: the caller reads the cast each frame and plays what a step
 * returns.
 */

/** A cast first seen later than this after its throw (s) began before audio did. */
const FRESH_SECONDS = 0.5;

/**
 * Where a fishing sound comes from: the angler, the magnet on its line, or nowhere in the world
 * (the result's stinger and the player's own voice, heard as the player's).
 */
export type FishingSource = 'angler' | 'magnet' | 'self';

export interface FishingShot {
  id: SoundSlotId;
  gain: number;
  delay: number;
  from: FishingSource;
}

/** The continuous sounds of a cast and their levels now, 0 to 1. */
export interface FishingLoops {
  bubbles: number;
  reel: number;
  winch: number;
  hum: number;
  creak: number;
  drip: number;
  /** The hydraulics of the heavy truck's winch arm and the crane's boom. */
  pump: number;
  /** The creak's pitch: higher under more strain. */
  creakRate: number;
}

export function createFishingLoops(): FishingLoops {
  return { bubbles: 0, reel: 0, winch: 0, hum: 0, creak: 0, drip: 0, pump: 0, creakRate: 1 };
}

/** Seconds the whoosh of the rope comes before the release: the length of the swing forward. */
const WHOOSH_LEAD = 0.3;

/** When the rope's whoosh starts after the button is let go, for a throw this long. */
export function swingDelay(distance: number): number {
  return Math.max(0, releaseSeconds(distance) - WHOOSH_LEAD);
}

/** The splash of a magnet by the tool that throws it. */
export function splashSlot(tool: ToolClass): SoundSlotId {
  if (tool === 1) return 'splash-small';
  if (tool === 4) return 'splash-large';
  return 'splash-medium';
}

/** The creak of the line under a stuck magnet, by how heavy it is. */
function strainShare(view: CastView | undefined): number {
  if (view?.kind !== 'stuck') return 0.6;
  switch (view.strain) {
    case 'almost':
      return 0.65;
    case 'heavy':
      return 0.8;
    case 'immovable':
      return 0.95;
  }
}

/** Every slot the fishing rig may play itself (the result's cues aside), for the wiring test. */
export const FISHING_SLOTS: readonly SoundSlotId[] = [
  'rope-swing',
  'crane-creak',
  'line-whizz',
  'splash-small',
  'splash-medium',
  'splash-large',
  'bubbles',
  'underwater-thunk',
  'cable-creak-strain',
  'reel-hand',
  'winch-motor',
  'electromagnet-hum',
  'drip-loop',
  'hydraulic-pump',
  'item-rattle-in-hand',
  'cable-snap',
];

/** A cast as the sounds read it. */
export type HeardCast = Pick<
  CastProgress,
  'startedAt' | 'distance' | 'tool' | 'phase' | 'reached' | 'view'
>;

export class FishingSounds {
  private castAt: number | undefined;
  private stage: RigStage | 'rest' | undefined;

  /**
   * One frame: `cast` the cast under way (or none), `now` milliseconds on the cast's clock.
   * Writes the loops' levels into `loops` and returns the sounds to start in `out`.
   */
  step(
    cast: HeardCast | undefined,
    now: number,
    loops: FishingLoops,
    out: FishingShot[],
  ): FishingShot[] {
    out.length = 0;
    loops.bubbles = 0;
    loops.reel = 0;
    loops.winch = 0;
    loops.hum = 0;
    loops.creak = 0;
    loops.drip = 0;
    loops.pump = 0;
    loops.creakRate = 1;
    if (cast === undefined) {
      this.castAt = undefined;
      this.stage = undefined;
      return out;
    }
    const { stage, seconds, sinceThrow } = castStage(cast, now);
    const fresh = cast.startedAt !== this.castAt;
    // A cast already under way when audio begins is not news: only its loops sound.
    const announce = !fresh || sinceThrow < FRESH_SECONDS;
    if (stage !== this.stage || fresh) {
      if (announce) this.begin(stage, cast, out);
      this.stage = stage;
      this.castAt = cast.startedAt;
    }
    this.hold(stage, seconds, cast, loops);
    return out;
  }

  /** The sounds that start with a stage. */
  private begin(stage: RigStage | 'rest', cast: HeardCast, out: FishingShot[]): void {
    const tool = cast.tool;
    switch (stage) {
      case 'throw':
        // The rope's whoosh rides the swing forward that ends with the release (`throw-motion.ts`).
        out.push(
          tool === 4
            ? shot('crane-creak', 0.5, 0.45)
            : shot('rope-swing', tool === 1 ? 0.7 : 0.5, swingDelay(cast.distance)),
        );
        return;
      case 'flight':
        out.push(shot('line-whizz', 0.35 + 0.35 * Math.min(1, cast.distance / 20), 0));
        return;
      case 'sink':
        out.push({ id: splashSlot(tool), gain: 0.8, delay: 0, from: 'magnet' });
        return;
      case 'tighten':
        out.push({ id: 'underwater-thunk', gain: 0.5, delay: 0.1, from: 'magnet' });
        return;
      case 'surface':
      case 'blast':
      case 'stuck':
        if (cast.view !== undefined) {
          for (const cue of outcomeCue(cast.view, tool)) {
            // The line snaps when the angler gives up, not while still fighting.
            if (stage === 'stuck' && cue.id === 'cable-snap') continue;
            out.push({ id: cue.id, gain: 1, delay: cue.delay, from: 'self' });
          }
        }
        return;
      case 'giveUp':
        out.push(shot('cable-snap', 0.8, 0));
        return;
      case 'show':
        if (cast.view?.kind === 'caught') out.push(shot('item-rattle-in-hand', 0.6, 0.2));
        return;
      default:
        return;
    }
  }

  /** The loops that sound through a stage. */
  private hold(
    stage: RigStage | 'rest',
    seconds: number,
    cast: HeardCast,
    loops: FishingLoops,
  ): void {
    const tool = cast.tool;
    const reeling = (level: number): void => {
      if (tool === 1) loops.reel = level;
      else loops.winch = level;
      if (tool === 4) {
        loops.hum = 0.5;
        // The boom holds the load up on its hydraulics.
        loops.pump = 0.2;
      }
    };
    switch (stage) {
      case 'throw':
        // The winch arm of the heavy truck and the crane's boom swing out on their hydraulics.
        if (tool >= 3) loops.pump = 0.45 * Math.min(1, seconds / 0.3);
        return;
      case 'sink':
        // Bubbles rise as it goes down, fewer as it settles.
        loops.bubbles = 0.5 * Math.max(0.25, 1 - seconds / 3);
        return;
      case 'tighten':
        loops.creak = 0.25 * Math.min(1, seconds / 0.6);
        loops.bubbles = 0.15;
        return;
      case 'pull':
        reeling(0.6);
        loops.creak = 0.35;
        loops.creakRate = 0.95;
        return;
      case 'stuck': {
        const strain = strainShare(cast.view);
        loops.creak = strain;
        loops.creakRate = 0.9 + 0.25 * strain;
        if (tool !== 1) loops.winch = 0.7;
        if (tool === 4) loops.hum = 0.5;
        if (tool >= 3) loops.pump = 0.35;
        return;
      }
      case 'surface':
        reeling(0.45);
        loops.drip = 0.25 * Math.min(1, seconds / 0.8);
        return;
      case 'show':
        loops.drip = 0.3 * Math.max(0, 1 - seconds / 2.6);
        return;
      case 'slack':
        reeling(0.4);
        return;
      default:
        return;
    }
  }
}

function shot(id: SoundSlotId, gain: number, delay: number): FishingShot {
  return { id, gain, delay, from: 'angler' };
}

/** The loops of the rig, by their field in `FishingLoops`. */
const LOOP_SLOTS = {
  bubbles: 'bubbles',
  reel: 'reel-hand',
  winch: 'winch-motor',
  hum: 'electromagnet-hum',
  creak: 'cable-creak-strain',
  drip: 'drip-loop',
  pump: 'hydraulic-pump',
} as const satisfies Readonly<Record<Exclude<keyof FishingLoops, 'creakRate'>, SoundSlotId>>;

type LoopName = keyof typeof LOOP_SLOTS;
const LOOP_NAMES = Object.keys(LOOP_SLOTS) as readonly LoopName[];

/** Where the angler and the magnet are, for the positional sounds. */
export interface FishingPlaces {
  readonly angler: { readonly x: number; readonly y: number; readonly z: number };
  readonly magnet: { readonly x: number; readonly y: number; readonly z: number } | undefined;
}

/** The runtime: the stepper, its loops as steered voices, and the wind-up of a held throw. */
export class FishingAudio {
  private readonly engine: AudioEngine;
  private readonly sounds = new FishingSounds();
  private readonly loops = createFishingLoops();
  private readonly shots: FishingShot[] = [];
  private readonly voices: Readonly<Record<LoopName, LoopVoice>>;
  private readonly charge: LoopVoice;

  constructor(engine: AudioEngine, context: BaseAudioContext, random: () => number = Math.random) {
    this.engine = engine;
    const voices = {} as Record<LoopName, LoopVoice>;
    for (const name of LOOP_NAMES) {
      voices[name] = new LoopVoice(engine, context, LOOP_SLOTS[name], { random });
    }
    this.voices = voices;
    this.charge = new LoopVoice(engine, context, 'throw-charge', { random });
  }

  /**
   * One frame: the cast under way (or none), `now` milliseconds on its clock, `charging` true
   * while a throw winds up with `power` 0 to 1, `dt` seconds since the last frame.
   */
  step(
    cast: HeardCast | undefined,
    now: number,
    charging: boolean,
    power: number,
    places: FishingPlaces,
    dt: number,
  ): void {
    this.sounds.step(cast, now, this.loops, this.shots);
    for (const name of LOOP_NAMES) {
      this.voices[name].set(this.loops[name], name === 'creak' ? this.loops.creakRate : 1, dt);
    }
    this.charge.set(charging ? 0.25 + 0.35 * power : 0, 0.9 + 0.25 * power, dt);
    for (const shot of this.shots) {
      if (shot.from === 'self') {
        this.engine.play(shot.id, { gain: shot.gain, delay: shot.delay });
        continue;
      }
      const at = shot.from === 'magnet' ? (places.magnet ?? places.angler) : places.angler;
      this.engine.play(shot.id, {
        gain: shot.gain,
        delay: shot.delay,
        at: { x: at.x, y: at.y, z: at.z },
        refDistance: shot.from === 'magnet' ? 8 : 4,
      });
    }
  }

  dispose(): void {
    for (const name of LOOP_NAMES) this.voices[name].dispose();
    this.charge.dispose();
  }
}
