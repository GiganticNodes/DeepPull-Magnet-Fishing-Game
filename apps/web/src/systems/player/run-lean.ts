import { Quat, Vec3, type GraphNode } from 'playcanvas';

import { DEG_TO_RAD, RAD_TO_DEG, clamp } from '../../engine/math/scalar.ts';
import { rotateInWorld } from './arm-clearance.ts';
import { jogShare } from './player-clips.ts';

/**
 * The weight of a runner on top of the gait clips, as a character in an open world game moves:
 * the body leans into a turn (the whole figure banks from the feet toward the inside of the
 * curve, more at a run than at a walk), the trunk tips forward when the player sets off or
 * speeds up into the run and rocks back a little when the player slows or stops, then settles.
 * The clips stay in place and lean nothing themselves; this adds the lean the motion asks for.
 * Presentation only: it never moves the player or reaches the chain.
 *
 * Signs: the model faces +Z with Y up and his left on +X; the heading turns +Z toward +X, so a
 * positive turn rate turns him to his left. `bank` > 0 leans him to his left, `pitch` > 0 tips
 * his trunk forward.
 */

/** Gravity, meters per second squared: the bank of a curve balances it against the turn. */
const GRAVITY = 9.81;

/**
 * The share of the balanced lean (the angle whose tangent is the sideways acceleration over
 * gravity) the figure shows: a runner leans less than a cyclist, and the player's heading turns
 * fast (9 radians a second), so the full angle would throw him over.
 */
export const BANK_SHARE = 0.4;

/** The largest bank in degrees: at a walk, and at the run. */
export const WALK_MAX_BANK_DEGREES = 3;
export const RUN_MAX_BANK_DEGREES = 10;

/** Degrees of trunk lean per meter per second squared of speeding up or slowing down. */
export const PITCH_PER_ACCELERATION_DEGREES = 1.3;

/** The largest forward lean (setting off) and backward lean (stopping), degrees. */
export const MAX_FORWARD_PITCH_DEGREES = 7;
export const MAX_BACK_PITCH_DEGREES = 4;

/**
 * The springs that carry the bank and the pitch to their targets: stiffness (per second squared)
 * and damping (per second). The pitch is underdamped (damping ratio about 0.65), so a stop
 * rocks back and settles once; the bank is nearly critical, so it never wobbles in a turn.
 */
export const PITCH_SPRING = { stiffness: 70, damping: 11 } as const;
export const BANK_SPRING = { stiffness: 60, damping: 14 } as const;

/** The longest spring step, seconds: longer frames are split, so a hitch never blows it up. */
const MAX_STEP = 1 / 60;

/** The angle between two headings, in (-PI, PI]. */
function headingDelta(from: number, to: number): number {
  const d = to - from;
  return Math.atan2(Math.sin(d), Math.cos(d));
}

/**
 * The bank a turn asks for, in radians (> 0 leans to his left): `BANK_SHARE` of the balanced
 * lean for the ground speed and the turn rate (radians a second, > 0 turning to his left),
 * capped by a limit that grows from the walk's to the run's with the share of the jog.
 */
export function bankTarget(speed: number, turnRate: number): number {
  if (!Number.isFinite(speed) || !Number.isFinite(turnRate) || speed <= 0) return 0;
  const balanced = Math.atan((speed * Math.abs(turnRate)) / GRAVITY);
  const run = jogShare(speed, true);
  const limit =
    (WALK_MAX_BANK_DEGREES + (RUN_MAX_BANK_DEGREES - WALK_MAX_BANK_DEGREES) * run) * DEG_TO_RAD;
  return Math.sign(turnRate) * Math.min(limit, BANK_SHARE * balanced);
}

/**
 * The trunk lean speeding up or slowing down asks for, in radians (> 0 forward): in proportion
 * to the acceleration (meters per second squared), capped forward and back.
 */
export function pitchTarget(acceleration: number): number {
  if (!Number.isFinite(acceleration)) return 0;
  return (
    clamp(
      acceleration * PITCH_PER_ACCELERATION_DEGREES,
      -MAX_BACK_PITCH_DEGREES,
      MAX_FORWARD_PITCH_DEGREES,
    ) * DEG_TO_RAD
  );
}

/** A damped spring: where it is and how fast it moves. */
export interface Spring {
  value: number;
  velocity: number;
}

/** Moves a spring toward `target` over `delta` seconds (semi-implicit Euler, in small steps). */
export function stepSpring(
  spring: Spring,
  target: number,
  stiffness: number,
  damping: number,
  delta: number,
): void {
  let left = Number.isFinite(delta) ? Math.max(0, delta) : 0;
  while (left > 0) {
    const step = Math.min(MAX_STEP, left);
    spring.velocity += (stiffness * (target - spring.value) - damping * spring.velocity) * step;
    spring.value += spring.velocity * step;
    left -= step;
  }
}

/**
 * The lean of the running figure over time: fed every frame with the smoothed ground speed and
 * the heading of the figure, it follows the speed's change and the heading's turn with its
 * springs. While `active` is false (standing in a clip that is no gait, swimming, reduced
 * motion) its targets are zero, so it eases back upright.
 */
export class RunLean {
  readonly bank: Spring = { value: 0, velocity: 0 };
  readonly pitch: Spring = { value: 0, velocity: 0 };
  private lastSpeed: number | undefined;
  private lastHeading: number | undefined;
  /** The acceleration of the last frame, smoothed, meters per second squared. */
  private acceleration = 0;

  update(speed: number, heading: number, delta: number, active: boolean): void {
    if (!(delta > 0)) return;
    const turnRate =
      this.lastHeading === undefined ? 0 : headingDelta(this.lastHeading, heading) / delta;
    const raw = this.lastSpeed === undefined ? 0 : (speed - this.lastSpeed) / delta;
    // The speed is already smoothed; a light extra smoothing keeps frame jitter out of the lean.
    this.acceleration += (raw - this.acceleration) * Math.min(1, delta * 20);
    this.lastSpeed = speed;
    this.lastHeading = heading;
    const bank = active ? bankTarget(speed, turnRate) : 0;
    const pitch = active ? pitchTarget(this.acceleration) : 0;
    stepSpring(this.bank, bank, BANK_SPRING.stiffness, BANK_SPRING.damping, delta);
    stepSpring(this.pitch, pitch, PITCH_SPRING.stiffness, PITCH_SPRING.damping, delta);
  }

  /** Upright and still, forgetting the last frame (after a teleport or getting out). */
  reset(): void {
    this.bank.value = 0;
    this.bank.velocity = 0;
    this.pitch.value = 0;
    this.pitch.velocity = 0;
    this.lastSpeed = undefined;
    this.lastHeading = undefined;
    this.acceleration = 0;
  }
}

// Scratch values: one player is posed at a time.
const BANK = new Quat();
const TIP = new Quat();
const ROOT = new Quat();
const SIDE = new Vec3();

/**
 * Poses the lean: the model's root banks about its forward axis at the feet (on top of its rest
 * rotation `rootRest`), and the lower spine tips about the body's side axis after the clip has
 * posed the skeleton, so the legs and the planted feet stay where the clip put them.
 */
export function applyRunLean(
  root: GraphNode,
  rootRest: Quat,
  spine: GraphNode | undefined,
  bank: number,
  pitch: number,
): void {
  // About +Z (`Vec3.BACK`): a negative angle moves the top toward +X, his left.
  BANK.setFromAxisAngle(Vec3.BACK, -bank * RAD_TO_DEG);
  root.setLocalRotation(ROOT.copy(rootRest).mul(BANK));
  if (spine === undefined || pitch === 0) return;
  // The body's side axis in world space: +X of the root.
  root.getWorldTransform().getX(SIDE).normalize();
  // About +X: a positive angle moves +Y toward +Z, the top forward.
  TIP.setFromAxisAngle(SIDE, pitch * RAD_TO_DEG);
  rotateInWorld(spine, TIP);
}

/** The lower spine bone the trunk lean tips, by its glTF name. */
export const LEAN_SPINE_BONE = 'mixamorig:Spine';

/** A gap between two posed frames longer than this (seconds) starts the lean afresh. */
const GAP_SECONDS = 0.2;

/** What the lean keeps per mounted model. */
interface LeanRig {
  readonly lean: RunLean;
  /** The root's own local rotation before any lean. */
  readonly rest: Quat;
  readonly spine: GraphNode | undefined;
  /** When the lean was last posed, milliseconds (`performance.now`). */
  posedAt: number;
}

const RIGS = new WeakMap<GraphNode, LeanRig>();

/** The lean of a model root, made the first time it is asked for (the root still at rest). */
function leanRigOf(root: GraphNode): LeanRig {
  let rig = RIGS.get(root);
  if (rig === undefined) {
    rig = {
      lean: new RunLean(),
      rest: root.getLocalRotation().clone(),
      spine: root.findByName(LEAN_SPINE_BONE) ?? undefined,
      posedAt: Number.NEGATIVE_INFINITY,
    };
    RIGS.set(root, rig);
  }
  return rig;
}

/**
 * Advances and poses the lean of the player model under `root` for one frame, after its clip
 * posed the skeleton: `speed` is the smoothed ground speed, `heading` the figure's heading, and
 * `active` is true while the gait plays on foot (false eases it upright). After a pause (the
 * player was in a vehicle) the lean starts afresh instead of reading the jump as a turn.
 */
export function poseRunLean(
  root: GraphNode,
  speed: number,
  heading: number,
  delta: number,
  active: boolean,
  now: number = performance.now(),
): void {
  const rig = leanRigOf(root);
  if (now - rig.posedAt > GAP_SECONDS * 1000) rig.lean.reset();
  rig.posedAt = now;
  rig.lean.update(speed, heading, delta, active);
  applyRunLean(root, rig.rest, rig.spine, rig.lean.bank.value, rig.lean.pitch.value);
}
