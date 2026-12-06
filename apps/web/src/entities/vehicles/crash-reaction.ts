import type { Entity, Vec3 } from 'playcanvas';
import { useState, type RefObject } from 'react';

import { useAfterPhysicsStep, useBeforePhysicsStep } from '../../engine/physics/physics-context.ts';
import type { RapierCollider, RapierRigidBody, RapierWorld } from '../../engine/physics/rapier.ts';
import { materialOf } from '../../systems/audio/impact-material.ts';
import { noteVehicleImpact, noteVehicleScrape } from '../../systems/audio/vehicle-feed.ts';
import {
  CAR_BANG_SPEED,
  CRASH_MIN_SPEED,
  CrashDebounce,
  SCRAPE_MIN_SPEED,
  SCRAPE_SHAKE,
  crashFeedback,
  closingSpeed,
  crashSeverity,
  impactSpeed,
  isGroundContact,
  joltSpin,
  scrapeKeep,
  slideSpeed,
  tireGripAfterCrash,
  type Vector3Like,
} from '../../systems/driving/crash.ts';
import type { VehicleMachine } from '../../systems/driving/vehicle-step.ts';
import {
  animalHitShake,
  endAnimalBrace,
  heldVelocity,
  takeAnimalHit,
} from '../../systems/wildlife/animal-hit-feed.ts';

/** A contact point this close (or overlapping) counts as touching, in meters. */
const TOUCH_METERS = 0.05;
/** The severity of the softest crash: a car met at speed by a vehicle that barely slowed. */
const LIGHTEST_CRASH = crashSeverity(CRASH_MIN_SPEED);

/** What the crash reaction of the driven body remembers between physics steps. */
export interface CrashState {
  /** The hull's velocity at the start of the step, while the player drives. */
  readonly before: { x: number; y: number; z: number };
  armed: boolean;
  /** The body continuous collision detection was turned on for. */
  ccdBody: RapierRigidBody | undefined;
  /** Seconds of physics steps, for the debounce and the tires' regrip. */
  time: number;
  /** The severity of the latest crash and when it happened, for the tires' regrip. */
  severity: number;
  hitAt: number;
  readonly debounce: CrashDebounce;
}

export function createCrashState(): CrashState {
  return {
    before: { x: 0, y: 0, z: 0 },
    armed: false,
    ccdBody: undefined,
    time: 0,
    severity: 0,
    hitAt: -Infinity,
    debounce: new CrashDebounce(),
  };
}

// Scratch values of the step: one driven vehicle exists.
const NORMAL = { x: 0, y: 0, z: 0 };
const BEST = { x: 0, y: 0, z: 0 };
const SPIN = { x: 0, y: 0, z: 0 };
const VELOCITY = { x: 0, y: 0, z: 0 };
const BEFORE = { x: 0, y: 0, z: 0 };
const AFTER = { x: 0, y: 0, z: 0 };
const OTHER = { x: 0, y: 0, z: 0 };
const HELD = { x: 0, z: 0 };

/**
 * Before a physics step: remembers the hull's velocity while the player drives (`driving`), and
 * gives the body continuous collision detection, so a fast vehicle never passes through a thin
 * post or a car.
 */
export function armCrash(
  crash: CrashState,
  chassis: RapierRigidBody | null,
  driving: boolean,
): void {
  crash.armed = false;
  if (chassis === null || !driving) return;
  if (crash.ccdBody !== chassis) {
    chassis.enableCcd(true);
    crash.ccdBody = chassis;
  }
  const velocity = chassis.linvel();
  crash.before.x = velocity.x;
  crash.before.y = velocity.y;
  crash.before.z = velocity.z;
  crash.armed = true;
}

/**
 * After a physics step: looks at the hull's contacts that are not the ground and answers a crash
 * (`systems/driving/crash.ts`). How hard it feels is the speed the vehicle lost into the obstacle;
 * a hit on a car that yields (a dynamic body) also counts when the two closed at `CAR_BANG_SPEED`
 * or faster, so even a heavy truck that barely slows hears the bang. A crash shakes and lurches the chase camera,
 * jolts the body (the nose dips into the obstacle), knocks the tires into a slide for a moment
 * (`crashFeedback.tireGrip`, read by `vehicle-step.ts`), and asks the audio for the impact
 * sound, once per hit (`CrashDebounce`). A hull that slides along a wall slows gently and
 * rumbles. Returns the severity of a crash answered in this step, 0 for none.
 */
export function stepCrash(
  crash: CrashState,
  world: RapierWorld,
  chassis: RapierRigidBody | null,
  step: number,
): number {
  crash.time += step;
  crashFeedback.tireGrip = crash.armed
    ? tireGripAfterCrash(crash.severity, crash.time - crash.hitAt)
    : 1;
  if (!crash.armed || chassis === null || chassis.numColliders() === 0) return 0;
  const hull: RapierCollider = chassis.collider(0);
  const after = chassis.linvel();
  AFTER.x = after.x;
  AFTER.y = after.y;
  AFTER.z = after.z;
  BEFORE.x = crash.before.x;
  BEFORE.y = crash.before.y;
  BEFORE.z = crash.before.z;
  const mass = chassis.mass();
  let impact = 0;
  let closing = 0;
  let slide = 0;
  let touching = 0;
  // What the hardest hit and the fastest slide met, for the sound of their material.
  let struck: RapierCollider | undefined;
  let slid: RapierCollider | undefined;
  world.contactPairsWith(hull, (other) => {
    if (other.isSensor()) return;
    world.contactPair(hull, other, (manifold, flipped) => {
      const count = manifold.numContacts();
      let close = false;
      for (let index = 0; index < count; index += 1) {
        if (manifold.contactDist(index) <= TOUCH_METERS) close = true;
      }
      if (!close) return;
      // From the hull into the obstacle.
      const normal = manifold.normal();
      const sign = flipped ? -1 : 1;
      NORMAL.x = normal.x * sign;
      NORMAL.y = normal.y * sign;
      NORMAL.z = normal.z * sign;
      if (isGroundContact(NORMAL)) return;
      touching += 1;
      const lost = impactSpeed(BEFORE, AFTER, NORMAL);
      let met = 0;
      const body = other.parent();
      if (body?.isDynamic() === true) {
        const velocity = body.linvel();
        OTHER.x = velocity.x;
        OTHER.y = velocity.y;
        OTHER.z = velocity.z;
        met = closingSpeed(BEFORE, AFTER, OTHER, mass / Math.max(1, body.mass()), NORMAL);
      }
      if (Math.max(lost, met) > Math.max(impact, closing)) {
        struck = other;
        BEST.x = NORMAL.x;
        BEST.y = NORMAL.y;
        BEST.z = NORMAL.z;
      }
      impact = Math.max(impact, lost);
      closing = Math.max(closing, met);
      const sliding = slideSpeed(AFTER, NORMAL);
      if (sliding > slide) {
        slide = sliding;
        slid = other;
      }
    });
  });
  if (touching === 0) return 0;

  if (impact >= CRASH_MIN_SPEED || closing >= CAR_BANG_SPEED) {
    // Felt by the speed lost; a car met hard enough is a crash even when the vehicle barely slows.
    const severity = Math.max(crashSeverity(impact), LIGHTEST_CRASH);
    if (!crash.debounce.accept(severity, crash.time)) return 0;
    crashFeedback.shake.hit(severity);
    crashFeedback.kick.hit(AFTER.x - BEFORE.x, AFTER.z - BEFORE.z);
    crashFeedback.lastSpeed = Math.max(impact, closing);
    crashFeedback.lastAt = crash.time;
    crashFeedback.crashes += 1;
    crash.severity = severity;
    crash.hitAt = crash.time;
    noteVehicleImpact(
      Math.max(impact, closing),
      struck === undefined ? 'stone' : materialOf(struck),
      closing > 0,
    );
    const jolt: Vector3Like = joltSpin(BEST, severity);
    const spin = chassis.angvel();
    SPIN.x = spin.x + jolt.x;
    SPIN.y = spin.y + jolt.y;
    SPIN.z = spin.z + jolt.z;
    chassis.setAngvel(SPIN, true);
    return severity;
  }
  if (slide >= SCRAPE_MIN_SPEED) {
    const keep = scrapeKeep(slide, step);
    VELOCITY.x = AFTER.x * keep;
    VELOCITY.y = AFTER.y;
    VELOCITY.z = AFTER.z * keep;
    chassis.setLinvel(VELOCITY, true);
    crashFeedback.shake.rumble(SCRAPE_SHAKE);
    noteVehicleScrape(slide, slid === undefined ? 'stone' : materialOf(slid));
  }
  return 0;
}

/**
 * Before a physics step (and before `armCrash`, so the change is never taken for a crash): gives
 * the driven body the change of velocity an animal hit queued (`systems/wildlife/animal-hit-feed.ts`):
 * the momentum a thrown animal took, or the push back of a braced one, and while the vehicle
 * leans on a braced animal, its speed into it. A felt hit shakes and lurches the chase camera;
 * one as hard as a crash also jolts the body and knocks the tires into a slide.
 */
export function applyAnimalHit(
  crash: CrashState,
  chassis: RapierRigidBody | null,
  driving: boolean,
): void {
  const hit = takeAnimalHit();
  if (hit === undefined) return;
  const { dvX, dvZ } = hit;
  if (chassis === null || !driving) {
    endAnimalBrace();
    return;
  }
  const velocity = chassis.linvel();
  heldVelocity(hit, velocity.x, velocity.z, HELD);
  endAnimalBrace();
  VELOCITY.x = HELD.x;
  VELOCITY.y = velocity.y;
  VELOCITY.z = HELD.z;
  chassis.setLinvel(VELOCITY, true);
  const dv = Math.hypot(dvX, dvZ);
  const shake = animalHitShake(dv);
  if (shake <= 0) return;
  crashFeedback.shake.hit(shake);
  crashFeedback.kick.hit(dvX, dvZ);
  if (dv < CRASH_MIN_SPEED) return;
  const severity = crashSeverity(dv);
  crash.severity = severity;
  crash.hitAt = crash.time;
  crashFeedback.lastSpeed = dv;
  crashFeedback.lastAt = crash.time;
  // From the hull into the animal: against the change of velocity.
  NORMAL.x = -dvX / dv;
  NORMAL.y = 0;
  NORMAL.z = -dvZ / dv;
  const jolt = joltSpin(NORMAL, severity);
  const spin = chassis.angvel();
  SPIN.x = spin.x + jolt.x;
  SPIN.y = spin.y + jolt.y;
  SPIN.z = spin.z + jolt.z;
  chassis.setAngvel(SPIN, true);
}

/**
 * The vehicle's answer to a crash (`armCrash`, `stepCrash`), wired to the physics steps of the
 * driven body. Rapier itself stops the vehicle, pushes it back, or turns it aside (the solid
 * props and the ambient cars give a little bounce). Only while the player drives: a vehicle
 * driven for the player or towed is kinematic.
 */
export function useCrashReaction(
  body: RefObject<RapierRigidBody | null>,
  machine: VehicleMachine,
): void {
  const [state] = useState(createCrashState);

  useBeforePhysicsStep(() => {
    applyAnimalHit(state, body.current, machine.bodyMode === 'drive');
    armCrash(state, body.current, machine.bodyMode === 'drive');
  });

  useAfterPhysicsStep((world) => {
    stepCrash(state, world, body.current, world.timestep);
  });
}

/** The offset of the shake applied to the chase camera last frame. */
const APPLIED = { x: 0, y: 0, z: 0 };
const SHAKE = { x: 0, y: 0, z: 0 };
const KICK = { x: 0, y: 0, z: 0 };

/**
 * Takes last frame's shake back out of a camera position read from the camera, so the camera's
 * own smoothing never follows the shake.
 */
export function removeCrashShake(position: Vec3): Vec3 {
  position.x -= APPLIED.x;
  position.y -= APPLIED.y;
  position.z -= APPLIED.z;
  return position;
}

/**
 * Places a camera at `position` plus this frame's crash shake and lurch, and remembers them for
 * `removeCrashShake`. With reduced motion the camera never shakes nor lurches.
 */
export function placeWithCrashShake(
  camera: Entity,
  position: Vec3,
  delta: number,
  reducedMotion: boolean,
): void {
  crashFeedback.shake.sample(delta, SHAKE);
  crashFeedback.kick.sample(delta, KICK);
  const scale = reducedMotion ? 0 : 1;
  APPLIED.x = (SHAKE.x + KICK.x) * scale;
  APPLIED.y = (SHAKE.y + KICK.y) * scale;
  APPLIED.z = (SHAKE.z + KICK.z) * scale;
  camera.setPosition(position.x + APPLIED.x, position.y + APPLIED.y, position.z + APPLIED.z);
}
