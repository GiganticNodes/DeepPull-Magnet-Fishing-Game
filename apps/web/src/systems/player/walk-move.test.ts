import { describe, expect, it } from 'vitest';

import { loadRapier, type Rapier, type RapierWorld } from '../../engine/physics/rapier.ts';
import {
  CAPSULE_CENTER,
  CAPSULE_HALF_HEIGHT,
  CAPSULE_RADIUS,
  GRAVITY,
  WALK_SPEED,
} from '../../entities/player/on-foot.ts';
import { RUN_SPEED } from '../../entities/player/pace.ts';
import { CAB_LAYOUTS } from '../driving/boarding.ts';
import { HULL_INSET_METERS } from '../driving/vehicle-hull.ts';
import { VEHICLE_SPECS } from '../driving/vehicle-specs.ts';
import { STEP_METERS } from '../locations/location-data.ts';
import { WALK_START_SPEED } from './player-clips.ts';
import { GroundSpeed, SPEED_WINDOW_STEPS } from './ground-speed.ts';
import {
  PUSH_OUT_METERS,
  UNSTICK_AFTER_SECONDS,
  WALK_OFFSET_METERS,
  WalkMover,
  boundStep,
  normalBound,
  type WalkController,
} from './walk-move.ts';

/**
 * The walk beside a parked vehicle (bug 39): out of the car the player pressed a movement key and
 * the figure ran on the spot. The parked vehicle is a kinematic body, and Rapier's character
 * controller takes every kinematic body within about 7 cm for a moving platform: it replaces
 * the part of the step along the contact normal with the body's velocity, zero for a parked
 * vehicle. The exit spot stood 4 cm off the car's hull and inside the pickup's and the truck's.
 */

const STEP = 1 / 60;
const CLASSES = [1, 2, 3, 4] as const;

interface Scene {
  readonly R: Rapier;
  readonly world: RapierWorld;
  readonly body: ReturnType<RapierWorld['createRigidBody']>;
  readonly capsule: ReturnType<RapierWorld['createCollider']>;
  readonly controller: WalkController;
  readonly hull: ReturnType<RapierWorld['createCollider']>;
  readonly car: ReturnType<RapierWorld['createRigidBody']>;
}

/** Ground, a parked vehicle of `toolClass` (kinematic, at the origin, facing +Z), the player. */
async function parked(
  toolClass: (typeof CLASSES)[number],
  feet: { readonly x: number; readonly y?: number; readonly z: number },
  carType: 'kinematic' | 'fixed' = 'kinematic',
): Promise<Scene> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -GRAVITY, z: 0 });
  world.timestep = STEP;
  world.createCollider(R.ColliderDesc.cuboid(40, 0.5, 40).setTranslation(0, -0.5, 0));
  const spec = VEHICLE_SPECS[toolClass];
  const car = world.createRigidBody(
    carType === 'kinematic' ? R.RigidBodyDesc.kinematicPositionBased() : R.RigidBodyDesc.fixed(),
  );
  // The hull of `DrivenVehicle`.
  const hull = world.createCollider(
    R.ColliderDesc.cuboid(
      spec.width / 2 - HULL_INSET_METERS,
      spec.hullHeight / 2,
      spec.length / 2 - HULL_INSET_METERS,
    ).setTranslation(0, spec.clearance + spec.hullHeight / 2, 0),
    car,
  );
  const body = world.createRigidBody(
    R.RigidBodyDesc.kinematicPositionBased().setTranslation(feet.x, feet.y ?? 0, feet.z),
  );
  const capsule = world.createCollider(
    R.ColliderDesc.capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS).setTranslation(
      0,
      CAPSULE_CENTER,
      0,
    ),
    body,
  );
  // The controller of `PlayerRig`.
  const controller = world.createCharacterController(WALK_OFFSET_METERS);
  controller.enableAutostep(STEP_METERS, 0.15, false);
  controller.enableSnapToGround(0.4);
  controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
  controller.setSlideEnabled(true);
  world.step();
  return { R, world, body, capsule, controller, hull, car };
}

/** The moves of a walk of `steps` physics steps at `speed` toward `angle` (0 is +Z, +X at pi/2). */
function walk(
  scene: Scene,
  mover: WalkMover | undefined,
  angle: number,
  speed: number,
  steps: number,
): { readonly net: number; readonly path: number; readonly shownSpeeds: number[] } {
  const { body, capsule, controller, world } = scene;
  const start = body.translation();
  const ground = new GroundSpeed();
  const shownSpeeds: number[] = [];
  let fall = 0;
  let path = 0;
  for (let index = 0; index < steps; index += 1) {
    const from = body.translation();
    ground.note(from.x, from.z, STEP);
    fall += GRAVITY * STEP;
    const desired = {
      x: Math.sin(angle) * speed * STEP,
      y: -fall * STEP,
      z: Math.cos(angle) * speed * STEP,
    };
    let moved: { x: number; y: number; z: number };
    if (mover === undefined) {
      // The walk before: the controller alone.
      controller.computeColliderMovement(capsule, desired);
      if (controller.computedGrounded()) fall = 0;
      moved = controller.computedMovement();
    } else {
      const step = mover.move(controller, capsule, desired, STEP, () => true);
      if (step.grounded) fall = 0;
      moved = { x: step.x, y: step.y, z: step.z };
    }
    const next = { x: from.x + moved.x, y: from.y + moved.y, z: from.z + moved.z };
    shownSpeeds.push(ground.speedTo(next.x, next.z));
    path += Math.hypot(moved.x, moved.z);
    body.setNextKinematicTranslation(next);
    world.step();
  }
  const end = body.translation();
  return { net: Math.hypot(end.x - start.x, end.z - start.z), path, shownSpeeds };
}

/** The eight ways a player may walk, in radians (0 forward along the vehicle). */
const WAYS = Array.from({ length: 8 }, (_, index) => (index * Math.PI) / 4);

describe('the step bound of a kinematic solid', () => {
  it('stops the step at the offset, eases out of an overlap, and lets a step away go', () => {
    expect(normalBound(0.5, 0)).toBeCloseTo(-(0.5 - WALK_OFFSET_METERS), 9);
    expect(normalBound(-0.05, 0)).toBeCloseTo(PUSH_OUT_METERS, 9);
    expect(normalBound(0.015, 0)).toBeCloseTo(WALK_OFFSET_METERS - 0.015, 9);
    // A solid 10 cm away coming 15 cm closer this step carries the player 7 cm.
    expect(normalBound(0.1, 0.15)).toBeCloseTo(0.15 - (0.1 - WALK_OFFSET_METERS), 9);
    const away = { x: 0.05, y: 0, z: 0 };
    expect(boundStep(away, { x: 1, y: 0, z: 0 }, normalBound(0.03, 0))).toBe(false);
    expect(away.x).toBe(0.05);
    const into = { x: -0.05, y: 0, z: 0.05 };
    expect(boundStep(into, { x: 1, y: 0, z: 0 }, normalBound(0.03, 0))).toBe(true);
    expect(into.x).toBeCloseTo(-(0.03 - WALK_OFFSET_METERS), 9);
    // The slide along the solid is kept.
    expect(into.z).toBe(0.05);
  });
});

describe('Rapier 0.19.2 holds a walk beside a parked kinematic vehicle (the fault worked around)', () => {
  it('keeps a player at the old exit spots from stepping straight away', async () => {
    for (const toolClass of [1, 2, 3] as const) {
      const scene = await parked(toolClass, CAB_LAYOUTS[toolClass].stand);
      // Straight away from the vehicle (+X), at a walk: nowhere.
      expect(walk(scene, undefined, Math.PI / 2, WALK_SPEED, 30).net).toBeLessThan(0.1);
      scene.world.free();
    }
  });

  it('keeps a player who walked into the parked car from walking away again', async () => {
    const scene = await parked(1, { x: 2, z: 0 });
    walk(scene, undefined, -Math.PI / 2, WALK_SPEED, 60);
    expect(walk(scene, undefined, Math.PI / 2, WALK_SPEED, 30).net).toBeLessThan(0.05);
    scene.world.free();
  });

  it('never holds a walk beside a fixed body', async () => {
    const scene = await parked(1, CAB_LAYOUTS[1].stand, 'fixed');
    expect(walk(scene, undefined, Math.PI / 2, WALK_SPEED, 30).net).toBeGreaterThan(0.7);
    scene.world.free();
  });
});

describe('the walk beside a parked vehicle (bug 39)', () => {
  it.each(CLASSES)(
    'walks and runs every way but into vehicle %i from its old exit spot',
    async (toolClass) => {
      const stand = CAB_LAYOUTS[toolClass].stand;
      for (const [pace, speed] of [
        ['walk', WALK_SPEED],
        ['run', RUN_SPEED],
      ] as const) {
        for (const angle of WAYS) {
          const scene = await parked(toolClass, stand);
          const mover = new WalkMover(scene.world);
          const seconds = 0.5;
          const result = walk(scene, mover, angle, speed, seconds / STEP);
          const free = speed * seconds;
          const away = Math.sin(angle);
          const label = `${pace} at ${((angle * 180) / Math.PI).toFixed(0)} degrees`;
          if (away < -0.5) {
            // Into the vehicle: held at its side, never through it.
            const end = scene.body.translation();
            expect(end.x, label).toBeGreaterThan(stand.x - 0.1);
          } else if (away < 0) {
            // Slanting into it: slides along its side.
            expect(result.net, label).toBeGreaterThan(free * 0.6);
          } else {
            expect(result.net, label).toBeGreaterThan(free * 0.9);
          }
          // Never forward and back on the spot: the path is the way covered.
          expect(result.path - result.net, label).toBeLessThan(0.1);
          scene.world.free();
        }
      }
    },
    60_000,
  );

  it('leaves the car after walking into its side', async () => {
    const scene = await parked(1, { x: 2, z: 0 });
    const mover = new WalkMover(scene.world);
    walk(scene, mover, -Math.PI / 2, WALK_SPEED, 60);
    const against = scene.body.translation().x;
    expect(against).toBeLessThan(1.2);
    expect(against).toBeGreaterThan(1.1 - 0.01);
    expect(walk(scene, mover, Math.PI / 2, WALK_SPEED, 30).net).toBeGreaterThan(0.7);
    scene.world.free();
  });

  it('is pushed by a kinematic body that moves into it, never overlapped by it', async () => {
    const scene = await parked(1, { x: 1.4, z: 0 });
    const mover = new WalkMover(scene.world);
    // The car slides sideways toward the standing player at 1 m/s for a second.
    for (let index = 0; index < 60; index += 1) {
      const at = scene.car.translation();
      scene.car.setNextKinematicTranslation({ x: at.x + STEP, y: at.y, z: at.z });
      const step = mover.move(
        scene.controller,
        scene.capsule,
        { x: 0, y: -0.01, z: 0 },
        STEP,
        () => true,
      );
      const from = scene.body.translation();
      scene.body.setNextKinematicTranslation({
        x: from.x + step.x,
        y: from.y + step.y,
        z: from.z + step.z,
      });
      scene.world.step();
    }
    const contact = scene.capsule.contactCollider(scene.hull, 1);
    expect(contact).not.toBeNull();
    expect(contact?.distance ?? -1).toBeGreaterThan(-0.03);
    // The car's side moved from 0.8 m to 1.8 m: the player stands past it.
    expect(scene.body.translation().x).toBeGreaterThan(1.8 + CAPSULE_RADIUS - 0.02);
    scene.world.free();
  });

  it('stands on the roof of a kinematic body', async () => {
    const spec = VEHICLE_SPECS[1];
    const top = spec.clearance + spec.hullHeight;
    const scene = await parked(1, { x: 0, y: top + 0.03, z: 0 });
    const mover = new WalkMover(scene.world);
    walk(scene, mover, 0, WALK_SPEED, 30);
    expect(scene.body.translation().y).toBeGreaterThan(top - 0.02);
    scene.world.free();
  });

  it('eases a player wedged in a solid out of it after a short time, a little at a time', async () => {
    // Overlapping a fixed vehicle's side by 15 cm and pushing into it.
    const scene = await parked(1, { x: 0.8 + CAPSULE_RADIUS - 0.15, z: 0 }, 'fixed');
    const mover = new WalkMover(scene.world);
    const start = scene.body.translation().x;
    const seconds: number[] = [];
    let unstuck = false;
    for (let index = 0; index < 90; index += 1) {
      const step = mover.move(
        scene.controller,
        scene.capsule,
        { x: -WALK_SPEED * STEP, y: -0.01, z: 0 },
        STEP,
        () => true,
      );
      if (step.unstuck && !unstuck) seconds.push(index * STEP);
      unstuck ||= step.unstuck;
      expect(Math.hypot(step.x, step.z)).toBeLessThan(0.03);
      const from = scene.body.translation();
      scene.body.setNextKinematicTranslation({
        x: from.x + step.x,
        y: from.y + step.y,
        z: from.z + step.z,
      });
      scene.world.step();
    }
    expect(unstuck).toBe(true);
    expect(seconds[0]).toBeGreaterThanOrEqual(UNSTICK_AFTER_SECONDS - STEP);
    const contact = scene.capsule.contactCollider(scene.hull, 1);
    expect(contact?.distance ?? 0).toBeGreaterThan(-0.006);
    // Out of the side it overlapped, not across anything.
    expect(scene.body.translation().x).toBeGreaterThan(start);
    expect(scene.body.translation().x).toBeLessThan(start + 0.2);
    scene.world.free();
  });
});

describe('the gait follows the ground the body covers', () => {
  it('stands while a held walk is flipped back and forth on the spot', () => {
    // Each step goes 6 cm (a run, 3.8 m/s), forward and back: a per step speed ran the clip.
    const ground = new GroundSpeed();
    let x = 0;
    const shown: number[] = [];
    for (let index = 0; index < 30; index += 1) {
      ground.note(x, 0, STEP);
      x += index % 2 === 0 ? RUN_SPEED * STEP : -RUN_SPEED * STEP;
      shown.push(ground.speedTo(x, 0));
    }
    // Once the window is full it reads as standing.
    expect(Math.max(...shown.slice(SPEED_WINDOW_STEPS))).toBeLessThan(WALK_START_SPEED);
  });

  it('stands at a wall the walk runs into, and at the old exit spot pressed away', async () => {
    const scene = await parked(1, CAB_LAYOUTS[1].stand);
    const held = walk(scene, undefined, Math.PI / 2, WALK_SPEED, 30);
    expect(Math.max(...held.shownSpeeds.slice(6))).toBeLessThan(WALK_START_SPEED);
    scene.world.free();
  });

  it('reads the walk and the run at their speeds once under way', async () => {
    for (const speed of [WALK_SPEED, RUN_SPEED]) {
      const scene = await parked(1, { x: 4, z: 0 });
      const result = walk(scene, new WalkMover(scene.world), 0, speed, 30);
      for (const shown of result.shownSpeeds.slice(8)) expect(shown).toBeCloseTo(speed, 1);
      scene.world.free();
    }
  });

  it('starts again after a jump (the player put somewhere)', () => {
    const ground = new GroundSpeed();
    ground.note(0, 0, STEP);
    ground.note(0.025, 0, STEP);
    ground.note(10, 0, STEP);
    expect(ground.speedTo(10.025, 0)).toBeCloseTo(1.5, 6);
    ground.reset();
    expect(ground.speedTo(1, 1)).toBe(0);
  });
});
