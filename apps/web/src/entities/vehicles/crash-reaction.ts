import type { Entity, Vec3 } from 'playcanvas';
import { useRef, type RefObject } from 'react';

import { useAfterPhysicsStep, useBeforePhysicsStep } from '../../engine/physics/physics-context.ts';
import type { RapierCollider, RapierRigidBody } from '../../engine/physics/rapier.ts';
import { emitSound } from '../../systems/audio/sound-bus.ts';
import {
  CRASH_MIN_SPEED,
  CrashDebounce,
  SCRAPE_MIN_SPEED,
  SCRAPE_SHAKE,
  crashFeedback,
  crashSeverity,
  impactSpeed,
  isGroundContact,
  joltSpin,
  scrapeKeep,
  slideSpeed,
  type Vector3Like,
} from '../../systems/driving/crash.ts';
import type { VehicleMachine } from '../../systems/driving/vehicle-step.ts';

/** A contact point this close (or overlapping) counts as touching, in meters. */
const TOUCH_METERS = 0.05;

interface CrashState {
  /** The hull's velocity at the start of the step, while the player drives. */
  readonly before: { x: number; y: number; z: number };
  armed: boolean;
  /** The body continuous collision detection was turned on for. */
  ccdBody: RapierRigidBody | undefined;
  /** Seconds of physics steps, for the debounce. */
  time: number;
  readonly debounce: CrashDebounce;
}

// Scratch values of the step: one driven vehicle exists.
const NORMAL = { x: 0, y: 0, z: 0 };
const BEST = { x: 0, y: 0, z: 0 };
const SPIN = { x: 0, y: 0, z: 0 };
const VELOCITY = { x: 0, y: 0, z: 0 };

/**
 * The vehicle's answer to a crash (`systems/driving/crash.ts`), wired to the physics steps of
 * the driven body. Before a step it remembers the hull's velocity; after it, it looks at the
 * hull's contacts that are not the ground and measures the speed lost into the obstacle. A
 * crash shakes the chase camera, jolts the body (the nose dips into the obstacle), and asks the
 * audio for the impact sound; a hull that slides along a wall slows gently and rumbles. Rapier
 * itself stops the vehicle or turns it aside (the solid props give a little bounce). The body
 * gets continuous collision detection, so a fast vehicle never passes through a thin post.
 * Only while the player drives: a vehicle driven for the player or towed is kinematic.
 */
export function useCrashReaction(
  body: RefObject<RapierRigidBody | null>,
  machine: VehicleMachine,
): void {
  const state = useRef<CrashState>({
    before: { x: 0, y: 0, z: 0 },
    armed: false,
    ccdBody: undefined,
    time: 0,
    debounce: new CrashDebounce(),
  });

  useBeforePhysicsStep(() => {
    const crash = state.current;
    const chassis = body.current;
    crash.armed = false;
    if (chassis === null || machine.bodyMode !== 'drive') return;
    if (crash.ccdBody !== chassis) {
      chassis.enableCcd(true);
      crash.ccdBody = chassis;
    }
    const velocity = chassis.linvel();
    crash.before.x = velocity.x;
    crash.before.y = velocity.y;
    crash.before.z = velocity.z;
    crash.armed = true;
  });

  useAfterPhysicsStep((world) => {
    const crash = state.current;
    const step = world.timestep;
    crash.time += step;
    const chassis = body.current;
    if (!crash.armed || chassis === null || chassis.numColliders() === 0) return;
    const hull: RapierCollider = chassis.collider(0);
    const after = chassis.linvel();
    let impact = 0;
    let slide = 0;
    let touching = 0;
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
        const speed = impactSpeed(crash.before, after, NORMAL);
        if (speed > impact) {
          impact = speed;
          BEST.x = NORMAL.x;
          BEST.y = NORMAL.y;
          BEST.z = NORMAL.z;
        }
        slide = Math.max(slide, slideSpeed(after, NORMAL));
      });
    });
    if (touching === 0) return;

    if (impact >= CRASH_MIN_SPEED) {
      const severity = crashSeverity(impact);
      if (crash.debounce.accept(severity, crash.time)) {
        crashFeedback.shake.hit(severity);
        crashFeedback.lastSpeed = impact;
        crashFeedback.lastAt = crash.time;
        crashFeedback.crashes += 1;
        emitSound('vehicle-impact');
        const jolt: Vector3Like = joltSpin(BEST, severity);
        const spin = chassis.angvel();
        SPIN.x = spin.x + jolt.x;
        SPIN.y = spin.y + jolt.y;
        SPIN.z = spin.z + jolt.z;
        chassis.setAngvel(SPIN, true);
      }
      return;
    }
    if (slide >= SCRAPE_MIN_SPEED) {
      const keep = scrapeKeep(slide, step);
      VELOCITY.x = after.x * keep;
      VELOCITY.y = after.y;
      VELOCITY.z = after.z * keep;
      chassis.setLinvel(VELOCITY, true);
      crashFeedback.shake.rumble(SCRAPE_SHAKE);
    }
  });
}

/** The offset of the shake applied to the chase camera last frame. */
const APPLIED = { x: 0, y: 0, z: 0 };
const SHAKE = { x: 0, y: 0, z: 0 };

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
 * Places a camera at `position` plus this frame's crash shake, and remembers the shake for
 * `removeCrashShake`. With reduced motion the camera never shakes.
 */
export function placeWithCrashShake(
  camera: Entity,
  position: Vec3,
  delta: number,
  reducedMotion: boolean,
): void {
  crashFeedback.shake.sample(delta, SHAKE);
  const scale = reducedMotion ? 0 : 1;
  APPLIED.x = SHAKE.x * scale;
  APPLIED.y = SHAKE.y * scale;
  APPLIED.z = SHAKE.z * scale;
  camera.setPosition(position.x + APPLIED.x, position.y + APPLIED.y, position.z + APPLIED.z);
}
