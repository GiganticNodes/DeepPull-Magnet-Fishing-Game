import type { ToolClass } from '@deeppull/game-data';

import type { SoundSlotId } from '../../assets/manifest.ts';
import type { CastView } from '../fishing-flow.ts';
import { STROKE_SECONDS } from '../fishing/line-path.ts';
import { LIFT_AT_SECONDS } from '../fishing/rope-hold.ts';
import { castStage, type CastProgress, type RigStage } from '../fishing/rig-stage.ts';
import { flightSeconds, releaseSeconds } from '../fishing/throw-motion.ts';
import { dbToGain } from './audio-mix.ts';
import { comesUp, liftCue, revealCue, type SoundCue } from './cues.ts';
import type { AudioEngine } from './engine.ts';
import { LoopVoice } from './loop-voice.ts';
import {
  CAST_DUCK,
  CAST_DUCK_AFTER_SPLASH,
  FISHING_LOOP_GAIN_DB,
  HEARTBEAT_AFTER_SECONDS,
  MAGNET_HERO,
  MISS_DUCK,
  PULL_DUCK,
  PULL_DUCK_EVERY,
  SPLASH_HERO,
  SURFACE_DUCK,
  coinParts,
  heartbeat,
  pullTension,
  splashOf,
  stingParts,
  strokeLevel,
  type BedDuck,
  type DistanceFloor,
} from './reward-mix.ts';
import type { SynthSound } from './reward-synth.ts';

/**
 * The magnet's way out, down, and back up, heard as the rig shows it (audio v2, bug 157): the
 * rope whooshes or the crane creaks as the throw goes, the line whizzes while the magnet flies,
 * it splashes big by its class where it lands (a hero sound: distance never buries it) with a
 * deep plunge under the splash, and bubbles as it sinks; it thunks on the bed as the line
 * tightens; the cable creaks under a strain that climbs while the pull goes on, the rope rasps
 * through the gloves on every pull of the hands, and a soft heartbeat comes in when the result
 * keeps the angler waiting. The find breaks the surface, its tier's jingle rings with a sparkle
 * and a deep hit from the higher tiers, the angler reacts by the tier, and coins tick as its
 * value shows. The rain, the lake, and the music duck under the cast and the find and come back
 * after (`reward-mix.ts`).
 *
 * Each sound starts with the stage of the rig timeline (`systems/fishing/rig-stage.ts`), so it
 * matches what the screen shows instead of the transaction's bookkeeping. Everything before the
 * result (the throw, the splash, the pull, the tension, the heartbeat) is the same for every
 * outcome. The result's sounds play when the rig shows the result: the magnet's as it comes out
 * of the water and is lifted (`liftCue`), the "got it" with the result card (`revealCue` at
 * `show`). The timeline reaches its result stages only once the player's own result is
 * decrypted, so nothing here can tell more than the screen. Pure: the caller reads the cast each frame and plays what a step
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
  /** Pitch, 1 as recorded. */
  rate?: number;
  /** A hero sound keeps this share of its level whatever its distance. */
  hero?: DistanceFloor;
}

/** A synthesized layer (`reward-synth.ts`) to play with the recorded sounds. */
export interface FishingLayer {
  sound: SynthSound;
  variant: number;
  gain: number;
  delay: number;
  rate: number;
  from: FishingSource;
}

/** A duck of the bed to ask for, `delay` seconds from now. */
export interface FishingDuck {
  duck: BedDuck;
  delay: number;
}

/** What a step asks for besides the recorded one-shots: synthesized layers and bed ducks. */
export interface FishingMoments {
  layers: FishingLayer[];
  ducks: FishingDuck[];
}

export function createFishingMoments(): FishingMoments {
  return { layers: [], ducks: [] };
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
  return splashOf(tool).id;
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

/** Seconds into `show` that the layers of the tier's jingle ring: with the jingle (`revealCue`). */
const STING_DELAY = 0;
/** Seconds into `show` that the value's coins start to tick, as the result card comes up. */
const COINS_DELAY = 0.35;
/** The level of the rope's rasp on each pull of the hands. */
const RASP_LEVEL = 0.4;
/** The level of the waiting heartbeat at its fullest (`heartbeat` scales it). */
const HEARTBEAT_LEVEL = 0.9;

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

/** True while the line is worked hand over hand or by the crank (the strokes and the strain). */
function working(stage: RigStage | 'rest', seconds: number): boolean {
  return (
    stage === 'tighten' ||
    stage === 'pull' ||
    stage === 'slack' ||
    (stage === 'surface' && seconds < LIFT_AT_SECONDS)
  );
}

export class FishingSounds {
  private castAt: number | undefined;
  private stage: RigStage | 'rest' | undefined;
  /** When the line began to be worked (ms), for the strokes' clock; undefined while it rests. */
  private lineAt: number | undefined;
  /** The last pull of the hands that rasped. */
  private stroke = -1;
  /** When the waiting heartbeat beats next, ms. */
  private beatAt: number | undefined;
  /** When the pull's duck is asked again, ms. */
  private duckAt: number | undefined;
  private readonly scratch = createFishingMoments();
  /** The line's tension of this frame (`pullTension` writes it). */
  private readonly tension = { creak: 0, rate: 1 };

  /**
   * One frame: `cast` the cast under way (or none), `now` milliseconds on the cast's clock.
   * Writes the loops' levels into `loops`, returns the recorded sounds to start in `out`, and
   * writes the synthesized layers and the bed's ducks into `moments`.
   */
  step(
    cast: HeardCast | undefined,
    now: number,
    loops: FishingLoops,
    out: FishingShot[],
    moments: FishingMoments = this.scratch,
  ): FishingShot[] {
    out.length = 0;
    moments.layers.length = 0;
    moments.ducks.length = 0;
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
      this.lineAt = undefined;
      this.beatAt = undefined;
      this.duckAt = undefined;
      return out;
    }
    const { stage, seconds, sinceThrow } = castStage(cast, now);
    const fresh = cast.startedAt !== this.castAt;
    // A cast already under way when audio begins is not news: only its loops sound.
    const announce = !fresh || sinceThrow < FRESH_SECONDS;
    if (stage !== this.stage || fresh) {
      if (announce) this.begin(stage, cast, out, moments);
      this.stage = stage;
      this.castAt = cast.startedAt;
    }
    this.hold(stage, seconds, now, cast, loops, moments, announce);
    return out;
  }

  /** The sounds that start with a stage. */
  private begin(
    stage: RigStage | 'rest',
    cast: HeardCast,
    out: FishingShot[],
    moments: FishingMoments,
  ): void {
    const tool = cast.tool;
    switch (stage) {
      case 'throw': {
        // The rope's whoosh rides the swing forward that ends with the release (`throw-motion.ts`).
        out.push(
          tool === 4
            ? shot('crane-creak', 0.8, 0.45)
            : shot('rope-swing', tool === 1 ? 1 : 0.85, swingDelay(cast.distance)),
        );
        // The bed steps back from the swing through the splash.
        const hold =
          releaseSeconds(cast.distance) +
          flightSeconds(cast.distance) +
          CAST_DUCK_AFTER_SPLASH -
          CAST_DUCK.attack;
        moments.ducks.push({ duck: { ...CAST_DUCK, hold: Math.max(0, hold) }, delay: 0 });
        return;
      }
      case 'flight':
        out.push(shot('line-whizz', 0.5 + 0.5 * Math.min(1, cast.distance / 20), 0));
        return;
      case 'sink': {
        const splash = splashOf(tool);
        // The plunge first: the splash stays the last shot of the stage.
        moments.layers.push(layer('plunge', 0, 0.9 * splash.plunge, 0, 1, 'magnet'));
        out.push({
          id: splash.id,
          gain: 1,
          delay: 0,
          from: 'magnet',
          rate: splash.rate,
          hero: SPLASH_HERO,
        });
        return;
      }
      case 'tighten':
        out.push({
          id: 'underwater-thunk',
          gain: 0.7,
          delay: 0.1,
          from: 'magnet',
          hero: MAGNET_HERO,
        });
        return;
      case 'surface': {
        // Nothing of the result while the magnet is under the water: it sounds as it comes out
        // and is lifted to the hand (`liftCue`), and the bed steps back for it then.
        const view = cast.view;
        if (view === undefined) return;
        this.pushCues(liftCue(view, tool), LIFT_AT_SECONDS, out);
        const found = view.kind === 'caught' || (view.kind === 'hazard' && view.defused);
        moments.ducks.push({ duck: found ? SURFACE_DUCK : MISS_DUCK, delay: LIFT_AT_SECONDS });
        return;
      }
      case 'blast': {
        // A shell that goes off shows at once: the boom with its flash.
        const view = cast.view;
        if (view === undefined) return;
        this.pushCues(revealCue(view), 0, out);
        moments.ducks.push({ duck: MISS_DUCK, delay: 0 });
        return;
      }
      case 'stuck': {
        const view = cast.view;
        if (view === undefined) return;
        // The line snaps when the angler gives up, not while still fighting.
        this.pushCues(
          revealCue(view).filter((cue) => cue.id !== 'cable-snap'),
          0,
          out,
        );
        return;
      }
      case 'giveUp':
        out.push(shot('cable-snap', 0.8, 0));
        moments.ducks.push({ duck: MISS_DUCK, delay: 0 });
        return;
      case 'show': {
        const view = cast.view;
        // The result card shows: the "got it" of a find (its tier's jingle with its layers and
        // the angler's reaction), or what else came up. A blast told its result already.
        if (view === undefined || !comesUp(view)) return;
        this.pushCues(revealCue(view), 0, out);
        if (view.kind === 'caught' && view.entry.kind === 'item') {
          for (const part of stingParts(view.entry.tier)) {
            moments.layers.push(
              layer(part.sound, part.variant, part.gain, STING_DELAY + part.delay, 1, 'self'),
            );
          }
        }
        if (view.kind === 'caught') out.push(shot('item-rattle-in-hand', 0.8, 0.2));
        // The coins of a find's value tick as the result card shows it. (A defused hazard's
        // bounty goes to the balance: the HUD's counter ticks it, `use-coin-ticks.ts`.)
        if (view.kind === 'caught') {
          for (const part of coinParts(view.value)) {
            moments.layers.push(
              layer(
                part.sound,
                part.variant,
                part.gain,
                COINS_DELAY + part.delay,
                part.rate,
                'self',
              ),
            );
          }
        }
        return;
      }
      default:
        return;
    }
  }

  /** Result cues as shots heard as the player's own, `offset` seconds after this frame. */
  private pushCues(cues: readonly SoundCue[], offset: number, out: FishingShot[]): void {
    for (const cue of cues) {
      out.push({
        id: cue.id,
        gain: cue.gain ?? 1,
        delay: offset + cue.delay,
        from: 'self',
        rate: cue.rate ?? 1,
      });
    }
  }

  /** The loops that sound through a stage, and the beats that keep time with it. */
  private hold(
    stage: RigStage | 'rest',
    seconds: number,
    now: number,
    cast: HeardCast,
    loops: FishingLoops,
    moments: FishingMoments,
    announce: boolean,
  ): void {
    const tool = cast.tool;
    // The line's clock: from the moment it is first worked, through the pull and the surfacing.
    if (working(stage, seconds)) {
      this.lineAt ??= now - seconds * 1_000;
    } else if (stage !== 'stuck') {
      this.lineAt = undefined;
      this.stroke = -1;
    }
    const clock = this.lineAt === undefined ? 0 : (now - this.lineAt) / 1_000;
    const reeling = (level: number): void => {
      if (tool === 1) {
        loops.reel = strokeLevel(clock, STROKE_SECONDS, level);
        // Each pull of the hands draws the rope through the gloves.
        const stroke = Math.floor(clock / STROKE_SECONDS);
        if (stroke !== this.stroke) {
          if (announce) {
            const rate = 0.95 + 0.1 * (stroke % 2);
            moments.layers.push(layer('rasp', stroke, RASP_LEVEL, 0.06, rate, 'angler'));
          }
          this.stroke = stroke;
        }
      } else {
        loops.winch = level;
      }
      if (tool === 4) {
        loops.hum = 0.5;
        // The boom holds the load up on its hydraulics.
        loops.pump = 0.2;
      }
    };
    // The bed stays back while the line works, a little at a time, so it comes back on its own.
    const pulling = stage === 'tighten' || stage === 'pull' || stage === 'stuck';
    if (pulling && announce) {
      if (this.duckAt === undefined || now >= this.duckAt) {
        moments.ducks.push({ duck: PULL_DUCK, delay: 0 });
        this.duckAt = now + PULL_DUCK_EVERY * 1_000;
      }
    } else {
      this.duckAt = undefined;
    }
    if (stage !== 'pull') this.beatAt = undefined;
    switch (stage) {
      case 'throw':
        // The winch arm of the heavy truck and the crane's boom swing out on their hydraulics.
        if (tool >= 3) loops.pump = 0.45 * Math.min(1, seconds / 0.3);
        return;
      case 'sink':
        // Bubbles rise as it goes down, fewer as it settles.
        loops.bubbles = 0.5 * Math.max(0.25, 1 - seconds / 3);
        return;
      case 'tighten': {
        const share = Math.min(1, seconds / 0.6);
        loops.creak = 0.3 * share;
        loops.creakRate = 0.92;
        loops.bubbles = 0.15;
        reeling(0.5 * share);
        return;
      }
      case 'pull': {
        // The strain climbs while the pull goes on: the build-up to the result.
        const tension = pullTension(seconds, this.tension);
        reeling(0.65);
        loops.creak = tension.creak;
        loops.creakRate = tension.rate;
        // The beat is looked up only when one is due, so a frame between beats allocates nothing.
        if (seconds < HEARTBEAT_AFTER_SECONDS) {
          this.beatAt = undefined;
        } else if (this.beatAt === undefined || now >= this.beatAt) {
          const beat = heartbeat(seconds);
          if (beat !== undefined) {
            if (announce) {
              moments.layers.push(
                layer('heartbeat', 0, HEARTBEAT_LEVEL * beat.level, 0, 1, 'self'),
              );
            }
            this.beatAt = now + beat.period * 1_000;
          }
        }
        return;
      }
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
        if (seconds < LIFT_AT_SECONDS) reeling(0.5);
        else if (tool !== 1) reeling(0.45);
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

function layer(
  sound: SynthSound,
  variant: number,
  gain: number,
  delay: number,
  rate: number,
  from: FishingSource,
): FishingLayer {
  return { sound, variant, gain, delay, rate, from };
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

/** Meters up to which the angler's sounds play at full level: the camera rides 3.6 m behind. */
const ANGLER_REF_DISTANCE = 4;

/**
 * The runtime: the stepper, its loops as steered voices on a bus lifted by
 * `FISHING_LOOP_GAIN_DB`, the synthesized layers, and the bed's ducks. (The throw has no held
 * wind-up any more, bug 158, so the loop of a winding throw is gone with it.)
 */
export class FishingAudio {
  private readonly engine: AudioEngine;
  private readonly sounds = new FishingSounds();
  private readonly loops = createFishingLoops();
  private readonly shots: FishingShot[] = [];
  private readonly moments = createFishingMoments();
  private readonly bus: GainNode;
  private readonly voices: Readonly<Record<LoopName, LoopVoice>>;

  constructor(engine: AudioEngine, context: BaseAudioContext, random: () => number = Math.random) {
    this.engine = engine;
    const trim = dbToGain(FISHING_LOOP_GAIN_DB);
    this.bus = context.createGain();
    this.bus.gain.value = trim;
    this.bus.connect(engine.output('sfx'));
    const voices = {} as Record<LoopName, LoopVoice>;
    for (const name of LOOP_NAMES) {
      voices[name] = new LoopVoice(engine, context, LOOP_SLOTS[name], {
        random,
        output: this.bus,
        trim,
      });
    }
    this.voices = voices;
  }

  /**
   * One frame: the cast under way (or none), `now` milliseconds on its clock, where the angler
   * and the magnet are, `dt` seconds since the last frame.
   */
  step(cast: HeardCast | undefined, now: number, places: FishingPlaces, dt: number): void {
    this.sounds.step(cast, now, this.loops, this.shots, this.moments);
    for (const name of LOOP_NAMES) {
      this.voices[name].set(this.loops[name], name === 'creak' ? this.loops.creakRate : 1, dt);
    }
    for (const shot of this.shots) {
      if (shot.from === 'self') {
        this.engine.play(shot.id, { gain: shot.gain, delay: shot.delay, rate: shot.rate });
        continue;
      }
      const at = this.placeOf(shot.from, places);
      this.engine.play(shot.id, {
        gain: shot.gain,
        delay: shot.delay,
        rate: shot.rate,
        at,
        refDistance: shot.hero?.refDistance ?? (shot.from === 'magnet' ? 8 : ANGLER_REF_DISTANCE),
        floor: shot.hero?.floor,
        maxDistance: shot.hero?.maxDistance,
      });
    }
    for (const part of this.moments.layers) {
      const hero = part.from === 'magnet' ? SPLASH_HERO : undefined;
      this.engine.playSynth(part.sound, {
        variant: part.variant,
        gain: part.gain,
        delay: part.delay,
        rate: part.rate,
        at: part.from === 'self' ? undefined : this.placeOf(part.from, places),
        refDistance: hero?.refDistance ?? ANGLER_REF_DISTANCE,
        floor: hero?.floor,
        maxDistance: hero?.maxDistance,
      });
    }
    for (const { duck, delay } of this.moments.ducks) this.engine.duckBed(duck, delay);
  }

  private placeOf(
    from: Exclude<FishingSource, 'self'>,
    places: FishingPlaces,
  ): { x: number; y: number; z: number } {
    const at = from === 'magnet' ? (places.magnet ?? places.angler) : places.angler;
    return { x: at.x, y: at.y, z: at.z };
  }

  dispose(): void {
    for (const name of LOOP_NAMES) this.voices[name].dispose();
    this.bus.disconnect();
  }
}
