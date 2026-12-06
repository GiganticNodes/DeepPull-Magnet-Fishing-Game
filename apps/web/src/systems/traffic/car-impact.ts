import type { Rapier, RapierRigidBody } from '../../engine/physics/rapier.ts';
import {
  CRASH_ANGULAR_DAMPING,
  CRASH_LINEAR_DAMPING,
  impactRestitution,
} from './traffic-physics.ts';

/**
 * The body side of a ram between the player's vehicle and an ambient car (presentation only,
 * off chain). A driving car is a kinematic box; a ram turns it into a dynamic body just before
 * the contact, so Rapier exchanges the momentum of the two real masses (`TrafficCarSpec.mass`,
 * `VehicleSpec.mass`): the player's vehicle loses speed in proportion, turns aside on an offset
 * hit, and the car is pushed away. The car's box bounces with the restitution of a car to car
 * hit at that closing speed (`impactRestitution`), combined by the larger value so the player's
 * hull (no bounce against walls) still springs back from a car. Taken back by its driver, the
 * car is kinematic again and loses the bounce. Both are allocation free.
 */

/** The car's collision box is the first collider of its body; the wheel balls follow it. */
const BOX_COLLIDER = 0;

/** Knocks an ambient car's body loose for a ram closing at `closing` m/s. */
export function loosenCarBody(rapier: Rapier, body: RapierRigidBody, closing: number): void {
  body.setBodyType(rapier.RigidBodyType.Dynamic, true);
  body.setLinearDamping(CRASH_LINEAR_DAMPING);
  body.setAngularDamping(CRASH_ANGULAR_DAMPING);
  body.enableCcd(true);
  if (body.numColliders() <= BOX_COLLIDER) return;
  const box = body.collider(BOX_COLLIDER);
  box.setRestitution(impactRestitution(closing));
  box.setRestitutionCombineRule(rapier.CoefficientCombineRule.Max);
}

/** Hands an ambient car's body back to its driver: kinematic, no continuous detection, no bounce. */
export function settleCarBody(rapier: Rapier, body: RapierRigidBody): void {
  body.setBodyType(rapier.RigidBodyType.KinematicPositionBased, true);
  body.enableCcd(false);
  if (body.numColliders() <= BOX_COLLIDER) return;
  const box = body.collider(BOX_COLLIDER);
  box.setRestitution(0);
  box.setRestitutionCombineRule(rapier.CoefficientCombineRule.Average);
}
