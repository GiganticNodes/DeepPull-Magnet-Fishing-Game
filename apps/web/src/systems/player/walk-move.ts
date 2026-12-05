import { liveColliders } from '../../engine/physics/live-collider.ts';
import type { RapierCollider, RapierWorld } from '../../engine/physics/rapier.ts';
import { WALK_GROUPS, groupsMeet } from '../collision/collision-groups.ts';

/**
 * One step of the walk (and the swim) through Rapier's kinematic character controller, without
 * the controller's moving platform rule.
 *
 * Rapier 0.19.2 treats every kinematic body within its ground prediction (the controller's
 * offset plus about 5 cm) as a moving platform: for each contact with one, it replaces the part
 * of the step along the contact normal with the body's own velocity there. A parked vehicle is a
 * kinematic body standing still, so a player within about 7 cm of it lost every bit of the step
 * that led away from it (pressing away did nothing) and, running along it, the step flipped
 * back and forth each physics step (the run clip played on the spot). The exit spot beside the
 * driver's door stands 4 cm off the car's hull and inside the pickup's and the truck's hulls,
 * so the player was often stuck right after getting out (bug 39). Fixed colliders never do this.
 *
 * So the controller here never meets a kinematic body. Before it runs, each kinematic solid the
 * walk meets near the capsule bounds the step along its contact normal instead: never closer
 * than the controller's offset, pushed out of an overlap a little each step, and carried along
 * by a body that moves into the player; a step away from it is always free. The controller then
 * resolves that step against the ground and every other solid as before.
 *
 * A player who is still wedged inside a solid after a short time with a movement key held (an
 * overlap the controller cannot leave) is eased out of it a centimeter or two per step, along the
 * contact normal, never into another solid: a nudge, never a jump.
 */

/** The character controller's offset: the gap it keeps to every solid, in meters. */
export const WALK_OFFSET_METERS = 0.02;
/** Kinematic solids are looked for this far beyond the step's own length, in meters. */
const REACH_MARGIN_METERS = 0.5;
/** An overlap with a kinematic solid is left by at most this much per physics step, meters. */
export const PUSH_OUT_METERS = 0.012;
/** A contact whose normal points up this much or more holds the player up (a roof, a deck). */
const SUPPORT_NORMAL_Y = Math.cos((50 * Math.PI) / 180);
/** A contact deeper than this counts as an overlap for the unstick, in meters. */
const OVERLAP_METERS = 0.005;
/** A side contact: its normal points no more than this much up or down. */
const SIDE_NORMAL_Y = 0.7;
/**
 * The step counts as stuck when it moves less than this share of what was asked, with at least
 * `MIN_ASKED_METERS` asked (a held movement key).
 */
const STUCK_SHARE = 0.1;
const MIN_ASKED_METERS = 0.005;
/** Stuck this long, in seconds, the player is eased out of the solid it overlaps. */
export const UNSTICK_AFTER_SECONDS = 0.4;
/** The ease out of an overlap per physics step, at most, in meters. */
export const UNSTICK_STEP_METERS = 0.02;
/** Where an ease out would go is tested this far above the capsule, clear of the ground. */
const EASE_LIFT_METERS = 0.1;

/** The character controller of the walk (Rapier's `KinematicCharacterController`). */
export type WalkController = ReturnType<RapierWorld['createCharacterController']>;

/** A translation, in meters. */
export interface Step3 {
  x: number;
  y: number;
  z: number;
}

/** The result of one step: the translation to apply, and whether the player stands on something. */
export interface WalkMove extends Step3 {
  grounded: boolean;
  /** True when this step eased the player out of an overlap (`UNSTICK_AFTER_SECONDS`). */
  unstuck: boolean;
}

/** A kinematic solid near the capsule, and its contact with it. */
interface NearSolid {
  readonly collider: RapierCollider;
}

/**
 * The bound a kinematic solid puts on the step along its contact normal `n` (pointing from the
 * solid to the player), in meters: the step's part along `n` must be at least this. A solid
 * `distance` away (negative: overlapping) moving toward the player by `approach` meters this
 * step. Pure, for the tests.
 */
export function normalBound(
  distance: number,
  approach: number,
  offset = WALK_OFFSET_METERS,
): number {
  const gap = distance - offset;
  // Never closer than the offset; out of an overlap a little per step.
  let bound = gap >= 0 ? -gap : Math.min(-gap, PUSH_OUT_METERS);
  // A solid that moves into the player carries it along.
  if (approach > 0) bound = Math.max(bound, approach - Math.max(gap, 0));
  return bound;
}

/**
 * Applies `normalBound` to `step` for a contact normal `n` (unit, from the solid to the player).
 * Returns true when the step was changed.
 */
export function boundStep(
  step: Step3,
  n: { readonly x: number; readonly y: number; readonly z: number },
  bound: number,
): boolean {
  const along = step.x * n.x + step.y * n.y + step.z * n.z;
  if (along >= bound) return false;
  const add = bound - along;
  step.x += n.x * add;
  step.y += n.y * add;
  step.z += n.z * add;
  return true;
}

/** Moves the walking capsule one physics step; one per player, allocates once. */
export class WalkMover {
  private readonly world: RapierWorld;
  private readonly live: (collider: RapierCollider) => boolean;
  /** Handles of the kinematic colliders near the capsule this step: the controller skips them. */
  private readonly kinematic = new Set<number>();
  private readonly near: NearSolid[] = [];
  private readonly found: RapierCollider[] = [];
  private keepNow: (collider: RapierCollider) => boolean = () => true;
  /** The controller's filter: the walk's own, without the kinematic solids of this step. */
  private readonly skipKinematic = (collider: RapierCollider): boolean =>
    !this.kinematic.has(collider.handle) && this.keepNow(collider);
  private readonly step: Step3 = { x: 0, y: 0, z: 0 };
  private readonly result: WalkMove = { x: 0, y: 0, z: 0, grounded: false, unstuck: false };
  private readonly center = { x: 0, y: 0, z: 0 };
  private readonly normal: Step3 = { x: 0, y: 0, z: 0 };
  private readonly half = { x: 0, y: 0, z: 0 };
  /** Seconds the held movement has not moved the player. */
  private stuckSeconds = 0;

  constructor(world: RapierWorld) {
    this.world = world;
    this.live = liveColliders(world);
  }

  /** Forgets the stuck time (the player was put somewhere new). */
  reset(): void {
    this.stuckSeconds = 0;
  }

  /**
   * The step of `capsule` toward `desired` (meters, this physics step of `dt` seconds) among the
   * colliders `keep` lets the walk meet. Call outside every Rapier query.
   */
  move(
    controller: WalkController,
    capsule: RapierCollider,
    desired: { readonly x: number; readonly y: number; readonly z: number },
    dt: number,
    keep: (collider: RapierCollider) => boolean,
  ): WalkMove {
    const step = this.step;
    step.x = desired.x;
    step.y = desired.y;
    step.z = desired.z;
    if (rawWalk()) return this.rawMove(controller, capsule, keep);
    const length = Math.hypot(desired.x, desired.y, desired.z);
    const reach = length + REACH_MARGIN_METERS;
    this.gather(capsule, reach, keep);

    // The kinematic solids bound the step along their normals.
    let supported = false;
    for (const { collider } of this.near) {
      const parent = collider.parent();
      if (parent?.isKinematic() !== true) continue;
      const contact = capsule.contactCollider(collider, reach);
      if (contact === null) continue;
      const n = this.normal;
      n.x = -contact.normal1.x;
      n.y = -contact.normal1.y;
      n.z = -contact.normal1.z;
      const velocity = parent.velocityAtPoint(contact.point2);
      const approach = (velocity.x * n.x + velocity.y * n.y + velocity.z * n.z) * dt;
      if (boundStep(step, n, normalBound(contact.distance, approach)) && n.y >= SUPPORT_NORMAL_Y) {
        supported = true;
      }
    }

    // The controller, against everything else the walk meets.
    this.keepNow = keep;
    controller.computeColliderMovement(capsule, step, undefined, WALK_GROUPS, this.skipKinematic);
    const moved = controller.computedMovement();
    const result = this.result;
    result.x = moved.x;
    result.y = moved.y;
    result.z = moved.z;
    result.grounded = controller.computedGrounded() || supported;
    result.unstuck = false;

    // Held movement that goes nowhere: eased out of an overlap after a short while.
    const asked = Math.hypot(desired.x, desired.z);
    const went = Math.hypot(moved.x, moved.z);
    if (asked >= MIN_ASKED_METERS && went < asked * STUCK_SHARE) this.stuckSeconds += dt;
    else this.stuckSeconds = 0;
    if (this.stuckSeconds >= UNSTICK_AFTER_SECONDS && this.easeOut(capsule, result)) {
      result.unstuck = true;
    }
    if (import.meta.env.DEV) traceStep(capsule, desired, step, result, this.kinematic.size);
    return result;
  }

  /** The walk as it was before bug 39: the controller alone (development comparison only). */
  private rawMove(
    controller: WalkController,
    capsule: RapierCollider,
    keep: (collider: RapierCollider) => boolean,
  ): WalkMove {
    controller.computeColliderMovement(capsule, this.step, undefined, WALK_GROUPS, keep);
    const moved = controller.computedMovement();
    const result = this.result;
    result.x = moved.x;
    result.y = moved.y;
    result.z = moved.z;
    result.grounded = controller.computedGrounded();
    result.unstuck = false;
    if (import.meta.env.DEV) traceStep(capsule, this.step, this.step, result, -1);
    return result;
  }

  /** The solids the walk meets within `reach` of the capsule, and the kinematic ones by handle. */
  private gather(
    capsule: RapierCollider,
    reach: number,
    keep: (collider: RapierCollider) => boolean,
  ): void {
    const at = capsule.translation();
    const shape = capsule.shape as { halfHeight?: number; radius?: number };
    const radius = shape.radius ?? 0.5;
    const halfHeight = shape.halfHeight ?? 0;
    this.center.x = at.x;
    this.center.y = at.y;
    this.center.z = at.z;
    this.half.x = radius + reach;
    this.half.y = halfHeight + radius + reach;
    this.half.z = radius + reach;
    this.found.length = 0;
    // Collected first and asked afterwards: nothing calls into Rapier inside its own query.
    this.world.collidersWithAabbIntersectingAabb(this.center, this.half, (collider) => {
      this.found.push(collider);
      return true;
    });
    this.kinematic.clear();
    this.near.length = 0;
    for (const collider of this.found) {
      if (collider.handle === capsule.handle) continue;
      const parent = collider.parent();
      if (parent?.isKinematic() === true) this.kinematic.add(collider.handle);
      if (collider.isSensor() || !this.live(collider) || !keep(collider)) continue;
      if (!groupsMeet(WALK_GROUPS, collider.collisionGroups())) continue;
      this.near.push({ collider });
    }
  }

  /**
   * Eases the capsule out of the solids it overlaps at its sides: the step becomes a short move
   * along their summed normals, taken only when the capsule there overlaps nothing new. Returns
   * true when it moved.
   */
  private easeOut(capsule: RapierCollider, result: WalkMove): boolean {
    let x = 0;
    let z = 0;
    let depth = 0;
    const overlapped = new Set<number>();
    for (const { collider } of this.near) {
      const contact = capsule.contactCollider(collider, 0);
      if (contact === null || contact.distance > -OVERLAP_METERS) continue;
      const ny = -contact.normal1.y;
      if (Math.abs(ny) > SIDE_NORMAL_Y) continue;
      x -= contact.normal1.x;
      z -= contact.normal1.z;
      depth = Math.max(depth, -contact.distance);
      overlapped.add(collider.handle);
    }
    const length = Math.hypot(x, z);
    if (overlapped.size === 0 || length < 1e-6) return false;
    const nudge = Math.min(depth + WALK_OFFSET_METERS, UNSTICK_STEP_METERS);
    const dx = (x / length) * nudge;
    const dz = (z / length) * nudge;
    const at = capsule.translation();
    this.center.x = at.x + dx;
    // Lifted a little, so the ground under the feet is not taken for a solid entered.
    this.center.y = at.y + EASE_LIFT_METERS;
    this.center.z = at.z + dz;
    const entered = this.world.intersectionWithShape(
      this.center,
      capsule.rotation(),
      capsule.shape,
      undefined,
      WALK_GROUPS,
      capsule,
      undefined,
      (collider) =>
        !overlapped.has(collider.handle) &&
        !collider.isSensor() &&
        this.live(collider) &&
        this.keepNow(collider),
    );
    if (entered !== null) return false;
    result.x = dx;
    result.y = Math.max(result.y, 0);
    result.z = dz;
    return true;
  }
}

/** One step of the walk as the development trace keeps it. */
interface TracedStep {
  readonly at: number;
  readonly capsule: Step3;
  readonly desired: Step3;
  readonly bounded: Step3;
  readonly moved: Step3;
  readonly grounded: boolean;
  readonly unstuck: boolean;
  /** Kinematic solids near the capsule (-1: the raw walk, which does not look). */
  readonly kinematicNear: number;
}

/** Steps the development trace keeps. */
const TRACE_STEPS = 240;

/**
 * Development aids: `window.__deepPullWalk.steps` holds the last steps of the walk (where the
 * capsule stood, the step asked, the step after the kinematic solids, the step the controller
 * gave, grounded), and `window.__deepPullRawWalk = true` walks with the controller alone, as
 * before bug 39, for before and after checks. Production builds have neither.
 */
function rawWalk(): boolean {
  if (!import.meta.env.DEV || typeof window === 'undefined') return false;
  return (window as { __deepPullRawWalk?: boolean }).__deepPullRawWalk === true;
}

function traceStep(
  capsule: RapierCollider,
  desired: { readonly x: number; readonly y: number; readonly z: number },
  bounded: Step3,
  result: WalkMove,
  kinematicNear: number,
): void {
  if (typeof window === 'undefined') return;
  const host = window as { __deepPullWalk?: { steps: TracedStep[] } };
  host.__deepPullWalk ??= { steps: [] };
  const steps = host.__deepPullWalk.steps;
  const at = capsule.translation();
  steps.push({
    at: performance.now(),
    capsule: { x: at.x, y: at.y, z: at.z },
    desired: { x: desired.x, y: desired.y, z: desired.z },
    bounded: { x: bounded.x, y: bounded.y, z: bounded.z },
    moved: { x: result.x, y: result.y, z: result.z },
    grounded: result.grounded,
    unstuck: result.unstuck,
    kinematicNear,
  });
  if (steps.length > TRACE_STEPS) steps.splice(0, steps.length - TRACE_STEPS);
}
