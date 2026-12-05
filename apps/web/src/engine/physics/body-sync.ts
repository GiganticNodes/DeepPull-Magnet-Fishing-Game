import { Quat, Vec3, type Entity } from 'playcanvas';

import type { RapierRigidBody } from './rapier.ts';

/**
 * A body whose entity follows it (ADR 0010), as `@react-three/rapier` moved the object of a
 * `RigidBody`: the pose before the last step is remembered, and the entity is drawn between it
 * and the pose after the step by the share of a step the accumulator holds. Sleeping bodies keep
 * their entity where it is.
 */
export interface SyncedBody {
  readonly body: RapierRigidBody;
  readonly entity: Entity;
  /** The pose before the last step; set before every step. */
  readonly previousPosition: Vec3;
  readonly previousRotation: Quat;
  /** False until the first step: there is no earlier pose to interpolate from yet. */
  hasPrevious: boolean;
}

export function syncedBody(body: RapierRigidBody, entity: Entity): SyncedBody {
  return {
    body,
    entity,
    previousPosition: new Vec3(),
    previousRotation: new Quat(),
    hasPrevious: false,
  };
}

/** Remembers the pose of a body before a step. */
export function rememberPose(synced: SyncedBody): void {
  const translation = synced.body.translation();
  const rotation = synced.body.rotation();
  synced.previousPosition.set(translation.x, translation.y, translation.z);
  synced.previousRotation.set(rotation.x, rotation.y, rotation.z, rotation.w);
  synced.hasPrevious = true;
}

// Scratch values of the sync: the physics steps of one host run one at a time.
const CURRENT_POSITION = new Vec3();
const CURRENT_ROTATION = new Quat();
const DRAWN_POSITION = new Vec3();
const DRAWN_ROTATION = new Quat();

/** Places the entity of a body at the pose `alpha` of the way from the last step's start. */
export function drawBody(synced: SyncedBody, alpha: number): void {
  const { body, entity } = synced;
  if (body.isSleeping()) return;
  const translation = body.translation();
  const rotation = body.rotation();
  CURRENT_POSITION.set(translation.x, translation.y, translation.z);
  CURRENT_ROTATION.set(rotation.x, rotation.y, rotation.z, rotation.w);
  if (synced.hasPrevious && alpha < 1) {
    DRAWN_POSITION.lerp(synced.previousPosition, CURRENT_POSITION, alpha);
    DRAWN_ROTATION.slerp(synced.previousRotation, CURRENT_ROTATION, alpha);
    entity.setPosition(DRAWN_POSITION);
    entity.setRotation(DRAWN_ROTATION);
  } else {
    entity.setPosition(CURRENT_POSITION);
    entity.setRotation(CURRENT_ROTATION);
  }
}

/**
 * Draws a body that was just put somewhere (`setTranslation`, a stand-up, a respawn) where it now
 * is, from this frame on: its entity moves there at once and the pose before the next step is the
 * new one, so the entity is never drawn between the old place and the new one. Without it the
 * entity kept its last drawn pose until the next step, then slid from wherever the body was
 * before over the step, and a camera aimed at it swung with it. Bodies other than `body` are left
 * alone; a body that has no entity of its own does nothing.
 */
export function snapSyncedBody(synced: Iterable<SyncedBody>, body: RapierRigidBody): void {
  for (const entry of synced) {
    if (entry.body !== body) continue;
    rememberPose(entry);
    const translation = body.translation();
    const rotation = body.rotation();
    entry.entity.setPosition(translation.x, translation.y, translation.z);
    entry.entity.setRotation(rotation.x, rotation.y, rotation.z, rotation.w);
  }
}
