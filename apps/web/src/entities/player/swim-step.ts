import type {
  Rapier,
  RapierCollider,
  RapierRigidBody,
  RapierWorld,
} from '../../engine/physics/rapier.ts';
import { useLocationStore } from '../../state/location-store.ts';
import type { MoveAxes } from '../../systems/input/input.ts';
import type { Interactable } from '../../systems/interaction/registry.ts';
import { waterSurfaceAt } from '../../systems/locations/water-surface.ts';
import {
  CLIMB_PUSH_SECONDS,
  CLIMB_SECONDS,
  canClimb,
  climbBody,
  climbOrigin,
  nextClimbPush,
  type Climb,
} from '../../systems/player/swim.ts';
import { playerJump } from '../../systems/player/jump.ts';
import {
  STROKE_RISE_SPEED,
  STROKE_SECONDS,
  SWIM_ACCELERATION,
  SWIM_DECELERATION,
  SWIM_TURN_SPEED,
  WATER_SPEEDS,
  SWIM_BED_CLEARANCE,
  floatHeight,
  floatStep,
  nextFigureDrop,
  nextWaterMode,
  nextWetness,
  noteSplash,
  playerWater,
  splashStrength,
  strokeVelocity,
  swimFigureDrop,
  type WaterMode,
} from '../../systems/player/water-state.ts';
import { headingOf, type Place } from '../../systems/world-layout.ts';
import { turnToward, walkVelocity } from './on-foot.ts';
import { playerState } from './player-state.ts';
import { createWaterProbe, type WaterProbe } from './water-probe.ts';
import { WayOutStep } from './way-out-step.ts';
import { WalkMover } from '../../systems/player/walk-move.ts';

/**
 * The player in the water, one physics step at a time, for the on foot rig (`PlayerRig.tsx`):
 * it finds the water and its depth under the player, keeps `playerWater` up to date for the
 * figure, the camera, and the effects, swims (a float on the surface moved by the character
 * controller, so docks, piles, and banks stop it) and climbs out at a climbable edge. Wading is
 * the rig's own walk at the slower speeds of `water-state.ts`. Presentation only: nothing here
 * reaches the chain, and the lakebed is only ever a collider.
 */

/** What the rig remembers about the walk, which the swim moves too. */
export interface SwimMotion {
  heading: number;
  yaw: number;
  velocity: Place;
  fallSpeed: number;
}

/** The parts of the rig a swim step moves. */
export interface SwimBody {
  readonly rigid: RapierRigidBody;
  readonly capsule: RapierCollider;
  readonly controller: ReturnType<RapierWorld['createCharacterController']>;
  /** The colliders the walk meets (`PlayerRig`'s filter). */
  readonly keep: (collider: RapierCollider) => boolean;
}

/** The snap to the ground the walk uses; a swimmer never snaps onto the bed. */
const WALK_SNAP_METERS = 0.4;
/** The prompt at a climbable edge: within reach of the player wherever it faces. */
const CLIMB_PROMPT_RADIUS = 3;

function approach(current: Place, target: Place, dt: number): Place {
  const dx = target.x - current.x;
  const dz = target.z - current.z;
  const gap = Math.hypot(dx, dz);
  const slowing = Math.hypot(target.x, target.z) < Math.hypot(current.x, current.z);
  const step = (slowing ? SWIM_DECELERATION : SWIM_ACCELERATION) * Math.max(0, dt);
  if (gap <= step || gap === 0) return { x: target.x, z: target.z };
  return { x: current.x + (dx / gap) * step, z: current.z + (dz / gap) * step };
}

const TURN = { x: 0, y: 0, z: 0, w: 1 };
const NEXT = { x: 0, y: 0, z: 0 };
const DESIRED = { x: 0, y: 0, z: 0 };

function turnTo(heading: number): typeof TURN {
  TURN.y = Math.sin(heading / 2);
  TURN.w = Math.cos(heading / 2);
  return TURN;
}

export class SwimStep {
  private readonly probe: WaterProbe;
  /** The swim's step through the character controller, kinematic solids held off. */
  private readonly mover: WalkMover;
  /** The hint toward the nearest way out for a player stuck at a shore (bug 58). */
  private readonly wayOut: WayOutStep;
  private vy = 0;
  private push = 0;
  private climb: { readonly path: Climb; seconds: number } | undefined;
  private climbAt: Climb | undefined;
  private requested = false;
  /** A stroke asked for by Space, taken by the next swimming step (bug 137). */
  private strokeAsked = false;
  /** Seconds since the last stroke. */
  private sinceStroke = Number.POSITIVE_INFINITY;
  private clock = 0;
  /** The prompt of a climbable edge; its target moves with the edge, so it is one object. */
  readonly climbPrompt: Interactable;
  /** Where the prompt stands: on the edge, moved with it. */
  private readonly promptAt = { x: 0, z: 0 };

  constructor(world: RapierWorld, rapier: Rapier) {
    this.probe = createWaterProbe(world, rapier);
    this.mover = new WalkMover(world);
    this.wayOut = new WayOutStep(this.probe);
    this.climbPrompt = {
      id: 'water:climb-out',
      position: this.promptAt,
      radius: CLIMB_PROMPT_RADIUS,
      label: 'Climb out',
      onInteract: () => {
        this.requested = true;
      },
    };
  }

  /** True while an edge in front can be climbed: the prompt offers it. */
  get canClimb(): boolean {
    return this.climbAt !== undefined && this.climb === undefined;
  }

  /** Space while swimming: one kick and pull, the body bobbing up and gliding on (bug 137). */
  stroke(): void {
    this.strokeAsked = true;
  }

  /** Forgets the water: the player stood up somewhere else (a spawn, the vehicle). */
  reset(): void {
    this.vy = 0;
    this.push = 0;
    this.strokeAsked = false;
    this.sinceStroke = Number.POSITIVE_INFINITY;
    this.climb = undefined;
    this.climbAt = undefined;
    this.requested = false;
    this.wayOut.reset();
    playerWater.climbSeconds = -1;
    playerWater.drop = 0;
    playerWater.mode = 'dry';
    playerWater.level = Number.NaN;
    playerWater.immersion = 0;
  }

  /**
   * One step. Returns true when the water moved the body this step (swimming or climbing out),
   * so the walk must not; false leaves the walk to the rig at the speeds of `playerWater.mode`.
   */
  step(body: SwimBody, motion: SwimMotion, axes: MoveAxes, running: boolean, dt: number): boolean {
    this.clock += dt;
    this.sinceStroke += dt;
    const stroke = this.strokeAsked;
    this.strokeAsked = false;
    const { rigid } = body;
    const from = rigid.translation();
    playerWater.running = running;

    if (this.climb !== undefined) return this.stepClimb(rigid, motion, dt);

    const loaded = useLocationStore.getState().loaded;
    const water = waterSurfaceAt(loaded, from.x, from.z);
    const previous = playerWater.mode;
    let mode: WaterMode = 'dry';
    let immersion = 0;
    let bed: number | undefined;
    if (water !== undefined && (from.y < water.level || previous === 'swim')) {
      immersion = water.level - from.y;
      bed = this.probe.bed(water, from.x, from.z);
      mode = nextWaterMode(previous, immersion, bed === undefined ? undefined : water.level - bed);
    }
    if (previous === 'dry' && mode !== 'dry' && water !== undefined) {
      // Coming down into wading water from a jump or a drop: the jump's splash (its sound is
      // the feet's), once; a landing that already splashed in the water throws no second one.
      const leaping =
        mode !== 'swim' && (playerJump.phase === 'air' || playerJump.phase === 'land');
      if (!(leaping && playerJump.landWet)) {
        noteSplash(
          leaping ? 'jump' : 'entry',
          splashStrength(Math.hypot(motion.velocity.x, motion.velocity.z), motion.fallSpeed),
          from.x,
          from.z,
        );
      }
    }
    if (mode === 'swim' && previous !== 'swim') this.vy = -motion.fallSpeed;
    playerWater.mode = mode;
    playerWater.level = water?.level ?? Number.NaN;
    playerWater.immersion = Math.max(0, immersion);
    playerWater.wetness = nextWetness(playerWater.wetness, mode, immersion, dt);
    // A swimmer over a bed too high to float freely is drawn lower than its body, which rests
    // on the bed; standing up, the figure comes back up to the body.
    const drop =
      mode === 'swim' && water !== undefined && bed !== undefined
        ? swimFigureDrop(water.level, bed)
        : 0;
    playerWater.drop = nextFigureDrop(playerWater.drop, drop, dt);

    // An edge in front, while in water deeper than a wade: climbing out of it.
    this.climbAt = undefined;
    if (water !== undefined && (mode === 'swim' || mode === 'deep' || mode === 'wade')) {
      const edge = this.probe.edge(
        from.x,
        from.z,
        motion.heading,
        water.level,
        from.y,
        body.keep,
        rigid,
      );
      if (canClimb(edge.facts)) {
        this.climbAt = {
          // From where the figure is drawn: a swimmer over a high bed is drawn under its body.
          from: { x: from.x, y: from.y - playerWater.drop, z: from.z },
          to: edge.stand,
          heading: motion.heading,
        };
        this.promptAt.x = edge.stand.x;
        this.promptAt.z = edge.stand.z;
      }
    }
    const moving = Math.hypot(axes.x, axes.y) > 1e-3;
    const inputHeading = moving
      ? (() => {
          const wanted = walkVelocity(axes, motion.yaw, 1);
          return headingOf(wanted.x, wanted.z);
        })()
      : undefined;
    this.push =
      this.climbAt === undefined ? 0 : nextClimbPush(this.push, inputHeading, motion.heading, dt);
    // Pushing against a shore with no way up here: a hint toward the nearest way out.
    if (water === undefined) this.wayOut.reset();
    else {
      const deep = mode === 'swim' || mode === 'deep' || mode === 'wade';
      const climbable = this.climbAt !== undefined;
      this.wayOut.step(water, from, moving, deep, climbable, motion.yaw, body.keep, rigid, dt);
    }
    if (this.climbAt !== undefined && (this.requested || this.push >= CLIMB_PUSH_SECONDS)) {
      this.climb = { path: this.climbAt, seconds: 0 };
      playerWater.drop = 0;
      this.requested = false;
      this.push = 0;
      return this.stepClimb(rigid, motion, 0);
    }
    this.requested = false;
    if (mode !== 'swim' || water === undefined) return false;

    // Swimming: across the surface at the swim speeds, turning slowly, the body afloat.
    const [slow, fast] = WATER_SPEEDS.swim;
    const wanted = walkVelocity(axes, motion.yaw, running ? fast : slow);
    motion.velocity = approach(motion.velocity, wanted, dt);
    motion.fallSpeed = 0;
    // Space: a kick and a pull, the body bobbing up and gliding on along its heading.
    if (stroke && this.sinceStroke >= STROKE_SECONDS) {
      this.sinceStroke = 0;
      this.vy = Math.max(this.vy, STROKE_RISE_SPEED);
      motion.velocity = strokeVelocity(motion.velocity, motion.heading);
      noteSplash('stroke', 0.2, from.x, from.z);
    }
    if (Math.hypot(wanted.x, wanted.z) > 0.05) {
      motion.heading = turnToward(
        motion.heading,
        headingOf(wanted.x, wanted.z),
        SWIM_TURN_SPEED * dt,
      );
    }
    // Afloat, never under the bed (a shelving bed just deep enough to swim).
    const afloat = Math.max(
      floatHeight(water.level, this.clock),
      (bed ?? -Infinity) + SWIM_BED_CLEARANCE,
    );
    const float = floatStep({ y: from.y, vy: this.vy }, afloat, dt);
    this.vy = float.vy;
    DESIRED.x = motion.velocity.x * dt;
    DESIRED.y = float.y - from.y;
    DESIRED.z = motion.velocity.z * dt;
    const kcc = body.controller;
    kcc.disableSnapToGround();
    // A vehicle stalled in the water never holds the swimmer on the spot (`walk-move.ts`).
    const moved = this.mover.move(kcc, body.capsule, DESIRED, dt, body.keep);
    kcc.enableSnapToGround(WALK_SNAP_METERS);
    NEXT.x = from.x + moved.x;
    NEXT.y = from.y + moved.y;
    NEXT.z = from.z + moved.z;
    rigid.setNextKinematicTranslation(NEXT);
    rigid.setNextKinematicRotation(turnTo(motion.heading));
    playerState.speed = Math.hypot(moved.x, moved.z) / Math.max(dt, 1e-6);
    return true;
  }

  /** Where the camera aims while climbing out: the body as the clip moves it; undefined otherwise. */
  climbBody(): { readonly x: number; readonly y: number; readonly z: number } | undefined {
    const climb = this.climb;
    if (climb === undefined) return undefined;
    return climbBody(climb.path, climb.seconds / CLIMB_SECONDS);
  }

  private stepClimb(rigid: RapierRigidBody, motion: SwimMotion, dt: number): boolean {
    const climb = this.climb;
    if (climb === undefined) return false;
    climb.seconds = Math.min(CLIMB_SECONDS, climb.seconds + dt);
    const share = climb.seconds / CLIMB_SECONDS;
    const origin = climbOrigin(climb.path, share);
    NEXT.x = origin.x;
    NEXT.y = origin.y;
    NEXT.z = origin.z;
    rigid.setNextKinematicTranslation(NEXT);
    motion.heading = climb.path.heading;
    rigid.setNextKinematicRotation(turnTo(motion.heading));
    motion.velocity = { x: 0, z: 0 };
    motion.fallSpeed = 0;
    playerState.speed = 0;
    playerWater.climbSeconds = climb.seconds;
    playerWater.wetness = nextWetness(playerWater.wetness, 'swim', 0, dt);
    if (share >= 1) {
      // Standing on the edge: the walk takes over from the next step.
      this.climb = undefined;
      playerWater.climbSeconds = -1;
      playerWater.mode = 'dry';
      playerWater.level = Number.NaN;
      playerWater.immersion = 0;
      this.vy = 0;
    }
    return true;
  }
}
