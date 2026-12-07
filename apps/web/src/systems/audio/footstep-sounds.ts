import type { SoundSlotId } from '../../assets/manifest.ts';
import type { JumpPhase } from '../player/jump.ts';
import type { WaterMode } from '../player/water-state.ts';
import type { GroundKind } from '../terrain/ground-kind.ts';

/**
 * The player's feet as the animation moves them (audio v2, section A 10): a footstep lands when
 * the walk's pose puts a foot down (the gait phase crosses 0 or 0.5, `entities/player/gait-feed.ts`),
 * a walking step or a running one by the jog's share, on the ground under the player, in
 * shallow water a splashing step; the jump's push-off grunts and its landing thuds by how hard it
 * was, or both splash in water (bug 137); the clothes rustle as the player sets off; a long run ends in a breath. The jetty's boards
 * creak under some steps. Pure: the caller reads the state each frame and plays what a step
 * returns. Public, purely visual state only.
 */

/** The walk is present enough in the pose for its feet to be heard. */
export const STEP_PRESENCE = 0.5;
/** The jog's share from which a step is a running step. */
export const RUN_SHARE = 0.5;
/** Ground speed (m/s) under which the player stands, and over which they set off. */
export const STAND_SPEED = 0.5;
export const SET_OFF_SPEED = 1.5;
/** Seconds of running after which stopping is out of breath. */
export const TIRED_AFTER_SECONDS = 12;
/** A landing at least this hard (`PlayerJump.impact`) is a hard one. */
export const HARD_LANDING = 0.5;
/** The share of steps on the jetty whose boards creak. */
export const CREAK_CHANCE = 0.3;
/** The share of jumps the player grunts at. */
export const GRUNT_CHANCE = 0.6;

export interface FootInput {
  /** Seconds since the last step. */
  readonly dt: number;
  readonly onFoot: boolean;
  /** The walk's ground speed, m/s. */
  readonly speed: number;
  /** The gait as the animator posed it (`playerGait`). */
  readonly phase: number;
  readonly presence: number;
  readonly jog: number;
  readonly ticks: number;
  readonly ground: GroundKind;
  /** True inside a building: a hall floor. */
  readonly indoors: boolean;
  readonly water: WaterMode;
  /** The jump (`playerJump`). */
  readonly jump: JumpPhase;
  readonly jumped: boolean;
  readonly impact: number;
  /** The jump left the ground in water (`PlayerJump.launchWet`). */
  readonly launchWet?: boolean;
  /** The jump came down in water (`PlayerJump.landWet`). */
  readonly landWet?: boolean;
  /** The jump is the low hop of a player standing chest deep: no grunt. */
  readonly hop?: boolean;
}

/** One sound of the feet: a slot and its level. */
export interface FootShot {
  id: SoundSlotId;
  gain: number;
}

type FootSurface = 'asphalt' | 'gravel' | 'grass' | 'wood';

/** The surface a ground sounds like under a shoe. */
export function footSurfaceOf(ground: GroundKind): FootSurface {
  switch (ground) {
    case 'asphalt':
    case 'paving':
    case 'path':
    case 'driveway':
      return 'asphalt';
    case 'deck':
      return 'wood';
    case 'shoulder':
    case 'track':
    case 'earth':
    case 'lake':
      return 'gravel';
    case 'verge':
    case 'field':
      return 'grass';
  }
}

const WALK_STEPS: Readonly<Record<FootSurface, SoundSlotId>> = {
  asphalt: 'footstep-asphalt',
  gravel: 'footstep-gravel',
  grass: 'footstep-grass',
  wood: 'footstep-wood',
};

const RUN_STEPS: Readonly<Record<FootSurface, SoundSlotId>> = {
  asphalt: 'footstep-run-asphalt',
  gravel: 'footstep-run-gravel',
  grass: 'footstep-run-grass',
  wood: 'footstep-run-wood',
};

/** The footstep of a ground, walking or running, indoors, or in shallow water. */
export function footstepSlot(
  ground: GroundKind,
  running: boolean,
  indoors: boolean,
  water: WaterMode,
): SoundSlotId {
  if (water === 'shallow' || water === 'wade') return 'footstep-shallow-water';
  if (indoors) return 'footstep-interior';
  const surface = footSurfaceOf(ground);
  return running ? RUN_STEPS[surface] : WALK_STEPS[surface];
}

/**
 * How many feet land between two gait phases (the phase moved forward by less than a cycle):
 * the contacts sit at 0 and 0.5.
 */
export function contactsBetween(before: number, after: number): number {
  const advance = (((after - before) % 1) + 1) % 1;
  return Math.floor((before + advance) * 2) - Math.floor(before * 2);
}

/**
 * The splash of a jump's push-off in water: ankle deep the feet slap out of it like a step,
 * deeper the legs throw water up.
 */
export function launchSplashSlot(water: WaterMode): SoundSlotId {
  return water === 'shallow' ? 'footstep-shallow-water' : 'splash-small';
}

/** The splash of a landing in water: a hard landing throws more. */
export function landingSplashSlot(impact: number): SoundSlotId {
  return impact >= HARD_LANDING ? 'splash-medium' : 'splash-small';
}

/** Every slot the feet may play, for the wiring test. */
export const FOOT_SLOTS: readonly SoundSlotId[] = [
  ...Object.values(WALK_STEPS),
  ...Object.values(RUN_STEPS),
  'footstep-interior',
  'footstep-shallow-water',
  'jetty-creak',
  'clothing-rustle',
  'breath-tired',
  'jump-grunt',
  'land-soft',
  'land-hard',
  'splash-small',
  'splash-medium',
];

export class FootstepSounds {
  private ticks = -1;
  private phase = 0;
  private jump: JumpPhase = 'ground';
  private moving = false;
  private ranFor = 0;
  private readonly random: () => number;

  constructor(random: () => number = Math.random) {
    this.random = random;
  }

  step(input: FootInput, out: FootShot[]): FootShot[] {
    out.length = 0;
    const dt = Math.max(0, Math.min(0.25, input.dt));
    if (!input.onFoot) {
      this.ticks = input.ticks;
      this.jump = 'ground';
      this.moving = false;
      this.ranFor = 0;
      return out;
    }
    const floating = input.water === 'deep' || input.water === 'swim';

    // A foot lands where the pose puts it down.
    const posed = input.ticks !== this.ticks && this.ticks >= 0;
    if (
      posed &&
      !floating &&
      input.jump === 'ground' &&
      input.presence >= STEP_PRESENCE &&
      input.speed > STAND_SPEED &&
      contactsBetween(this.phase, input.phase) > 0
    ) {
      const running = input.jog >= RUN_SHARE;
      const id = footstepSlot(input.ground, running, input.indoors, input.water);
      push(out, id, (running ? 0.9 : 0.7) * (0.75 + 0.25 * input.presence));
      if (
        input.ground === 'deck' &&
        !input.indoors &&
        input.water === 'dry' &&
        this.random() < CREAK_CHANCE
      ) {
        push(out, 'jetty-creak', running ? 0.6 : 0.45);
      }
    }
    this.ticks = input.ticks;
    this.phase = input.phase;

    // Setting off rustles the clothes; stopping after a long run is out of breath.
    const moving = this.moving ? input.speed > STAND_SPEED : input.speed > SET_OFF_SPEED;
    if (moving && !this.moving && !floating) push(out, 'clothing-rustle', 0.5);
    if (moving && input.jog >= 0.6) this.ranFor += dt;
    else if (!moving) {
      if (this.moving && this.ranFor >= TIRED_AFTER_SECONDS) push(out, 'breath-tired', 0.6);
      this.ranFor = 0;
    }
    this.moving = moving;

    // The jump: the push-off and the landing.
    if (input.jump !== this.jump) {
      if (input.jump === 'air' && input.jumped && this.jump === 'windup') {
        push(out, 'clothing-rustle', 0.4);
        if (input.launchWet === true) push(out, launchSplashSlot(input.water), 0.75);
        if (input.hop !== true && this.random() < GRUNT_CHANCE) push(out, 'jump-grunt', 0.55);
      }
      if (input.jump === 'land' && input.landWet === true) {
        // The feet come down on the bed under the water: a splash, no thud.
        push(out, landingSplashSlot(input.impact), 0.7 + 0.3 * Math.min(1, input.impact));
      } else if (input.jump === 'land' && !floating) {
        const hard = input.impact >= HARD_LANDING;
        push(out, hard ? 'land-hard' : 'land-soft', 0.55 + 0.45 * Math.min(1, input.impact));
      }
      this.jump = input.jump;
    }
    return out;
  }
}

function push(out: FootShot[], id: SoundSlotId, gain: number): void {
  out.push({ id, gain });
}
