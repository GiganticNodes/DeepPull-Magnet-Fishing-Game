import { describe, expect, it } from 'vitest';

import { loadRapier, type RapierWorld } from '../../engine/physics/rapier.ts';
import type { MoveAxes } from '../input/input.ts';
import {
  createDriveIntent,
  intentCommand,
  stepDriveIntent,
  type DriveIntent,
} from './drive-intent.ts';
import { DIRECTION_CHANGE_SPEED, steerToward, throttleOf } from './handling.ts';
import { slopeOfRotation } from './hill.ts';
import {
  CHASSIS_LINEAR_DAMPING,
  SURFACE_GRIP,
  createDrivetrain,
  stepDrivetrain,
  type Drivetrain,
} from './powertrain.ts';
import {
  applyCommand,
  setGroundSlip,
  setUpWheels,
  type VehicleController,
} from './vehicle-controller.ts';
import {
  GRAVITY,
  VEHICLE_SPECS,
  hullMass,
  wheelPlacements,
  type VehicleSpec,
} from './vehicle-specs.ts';
import { inWater } from './water-drag.ts';
import {
  createWadeState,
  measureWater,
  pushWater,
  stepWade,
  wadeGrip,
  type LevelAt,
  type WadeState,
} from './wading.ts';

const STEP = 1 / 60;
const ANGULAR_DAMPING = 1.2;
const HULL_INSET = 0.05;

interface Ground {
  readonly height: (x: number, z: number) => number;
  readonly level: LevelAt;
  readonly halfX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

interface Rig {
  readonly world: RapierWorld;
  readonly chassis: ReturnType<RapierWorld['createRigidBody']>;
  readonly controller: VehicleController;
  readonly drivetrain: Drivetrain;
  readonly intent: DriveIntent;
  readonly wade: WadeState;
  readonly spec: VehicleSpec;
  readonly ground: Ground;
  steering: number;
}

const CELL = 0.25;

async function rigOn(spec: VehicleSpec, ground: Ground, x: number, z: number, heading = 0) {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -GRAVITY, z: 0 });
  world.timestep = STEP;
  const columns = Math.round((2 * ground.halfX) / CELL);
  const rows = Math.round((ground.maxZ - ground.minZ) / CELL);
  const vertices = new Float32Array((columns + 1) * (rows + 1) * 3);
  let at = 0;
  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const px = -ground.halfX + column * CELL;
      const pz = ground.minZ + row * CELL;
      vertices.set([px, ground.height(px, pz), pz], at);
      at += 3;
    }
  }
  const indices = new Uint32Array(columns * rows * 6);
  at = 0;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const a = row * (columns + 1) + column;
      const c = a + columns + 1;
      indices.set([a, c, a + 1, a + 1, c, c + 1], at);
      at += 6;
    }
  }
  world.createCollider(R.ColliderDesc.trimesh(vertices, indices));
  const mass = hullMass(spec);
  const hullCenter = spec.clearance + spec.hullHeight / 2;
  const chassis = world.createRigidBody(
    R.RigidBodyDesc.dynamic()
      .setTranslation(x, ground.height(x, z) + 0.05, z)
      .setRotation({ x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) })
      .setAngularDamping(ANGULAR_DAMPING)
      .setLinearDamping(CHASSIS_LINEAR_DAMPING)
      .setCanSleep(false),
  );
  world.createCollider(
    R.ColliderDesc.cuboid(
      spec.width / 2 - HULL_INSET,
      spec.hullHeight / 2,
      spec.length / 2 - HULL_INSET,
    )
      .setTranslation(0, hullCenter, 0)
      .setFriction(0.4)
      .setMassProperties(
        mass.mass,
        { x: 0, y: mass.centerOfMassHeight - hullCenter, z: mass.centerOfMassZ },
        { x: mass.inertia[0], y: mass.inertia[1], z: mass.inertia[2] },
        { x: 0, y: 0, z: 0, w: 1 },
      ),
    chassis,
  );
  const controller = world.createVehicleController(chassis);
  setUpWheels(controller, spec);
  const rig: Rig = {
    world,
    chassis,
    controller,
    drivetrain: createDrivetrain(),
    intent: createDriveIntent(),
    wade: createWadeState(),
    spec,
    ground,
    steering: 0,
  };
  return rig;
}

/** Drives the rig with the calls of `vehicle-step.ts`. */
function drive(
  rig: Rig,
  seconds: number,
  input: (time: number) => MoveAxes,
  random: () => number = () => 1,
  water = true,
): void {
  const { world, chassis, controller, drivetrain, intent, spec, ground, wade } = rig;
  const wheels = wheelPlacements(spec);
  const steps = Math.round(seconds / STEP);
  for (let index = 0; index < steps; index += 1) {
    const axes = input(index * STEP);
    const speed = controller.currentVehicleSpeed();
    const throttle = throttleOf(axes);
    measureWater(
      wade,
      chassis,
      controller,
      spec,
      wheels.length,
      water ? ground.level : () => undefined,
    );
    const held = stepWade(wade, spec, throttle, speed, STEP, random);
    stepDrivetrain(
      drivetrain,
      spec,
      speed,
      throttle,
      SURFACE_GRIP.grass,
      DIRECTION_CHANGE_SPEED,
      STEP,
      0,
      0,
      slopeOfRotation(chassis.rotation()),
    );
    setGroundSlip(controller, spec, wheels.length, drivetrain.slip * wadeGrip(wade));
    stepDriveIntent(intent, throttle, speed, STEP);
    drivetrain.reverse = intent.gear === 'reverse';
    const pedals = intentCommand(spec, intent, axes, speed, STEP, drivetrain);
    const command = inWater(pedals, spec, held, STEP);
    rig.steering = steerToward(rig.steering, command.steering, spec.steerRate, STEP);
    applyCommand(controller, wheels, command, rig.steering);
    controller.updateVehicle(STEP);
    pushWater(wade, chassis, spec, STEP);
    world.step();
  }
}

const FULL: MoveAxes = { x: 0, y: 1 };
const NONE: MoveAxes = { x: 0, y: 0 };
const CAR = VEHICLE_SPECS[1];
const PICKUP = VEHICLE_SPECS[2];
/** The creek under the truss bridge (the Bridge Creek location): its bed and its water. */
const CREEK_BED = -1.34;
const CREEK_LEVEL = -0.78;
const lucky = () => 1;

/** A bank across +Z: flat bed at `bed` until z = 0, then rising at `grade` to 0, then flat. */
function bank(bed: number, grade: number, level: number | undefined): Ground {
  const height = (_x: number, z: number) => (z <= 0 ? bed : Math.min(0, bed + grade * z));
  return {
    height,
    level: (x, z) => (level !== undefined && height(x, z) < level ? level : undefined),
    halfX: 10,
    minZ: -30,
    maxZ: 150,
  };
}

function kmh(rig: Rig): number {
  return rig.controller.currentVehicleSpeed() * 3.6;
}

describe('a vehicle in a shallow stream (bug 151)', () => {
  it('drives the starter car along the creek under the bridge at a crawl', async () => {
    const rig = await rigOn(CAR, bank(CREEK_BED, 0, CREEK_LEVEL), 0, -25);
    drive(rig, 6, () => FULL, lucky);
    expect(rig.wade.band).toBe('medium');
    expect(rig.wade.engine.stalled).toBe(false);
    expect(kmh(rig)).toBeGreaterThan(5);
    expect(kmh(rig)).toBeLessThan(13);
    expect(rig.chassis.translation().z).toBeGreaterThan(-15);
    // And back out the way it came, in reverse.
    const z = rig.chassis.translation().z;
    drive(rig, 6, () => ({ x: 0, y: -1 }), lucky);
    expect(rig.chassis.translation().z).toBeLessThan(z - 3);
    rig.world.free();
  });

  it('slows in shallow water but keeps driving', async () => {
    const rig = await rigOn(CAR, bank(-0.25, 0, 0), 0, -25);
    drive(rig, 6, () => FULL, lucky);
    expect(rig.wade.band).toBe('shallow');
    expect(kmh(rig)).toBeGreaterThan(15);
    expect(kmh(rig)).toBeLessThan(32);
    rig.world.free();
  });

  it('stalls when pushed hard and unlucky, and restarts once the throttle is let go', async () => {
    const rig = await rigOn(CAR, bank(CREEK_BED, 0, CREEK_LEVEL), 0, -25);
    drive(
      rig,
      4,
      () => FULL,
      () => 0,
    );
    expect(rig.wade.engine.stalled).toBe(true);
    drive(
      rig,
      2,
      () => FULL,
      () => 0,
    );
    expect(Math.abs(kmh(rig))).toBeLessThan(1);
    drive(rig, 1.5, () => NONE, lucky);
    expect(rig.wade.engine).toMatchObject({ stalled: false, restarts: 1 });
    drive(rig, 3, () => FULL, lucky);
    expect(kmh(rig)).toBeGreaterThan(4);
    rig.world.free();
  });

  it('climbs a natural bank out of the water as it would on dry land', async () => {
    for (const spec of [CAR, PICKUP]) {
      for (const level of [undefined, CREEK_LEVEL]) {
        const rig = await rigOn(spec, bank(CREEK_BED, 0.25, level), 0, -spec.length / 2 - 6);
        drive(rig, 9, () => FULL, lucky);
        // Up the bank (its top is at z = 5.4) and on over the field.
        expect(rig.chassis.translation().z).toBeGreaterThan(8);
        expect(rig.chassis.translation().y).toBeGreaterThan(-0.1);
        rig.world.free();
      }
    }
  });

  it('keeps a steep bank a wall, wet or dry', async () => {
    for (const level of [undefined, CREEK_LEVEL]) {
      const rig = await rigOn(CAR, bank(CREEK_BED, 1, level), 0, -CAR.length / 2 - 3);
      drive(rig, 8, () => FULL, lucky);
      expect(rig.chassis.translation().y).toBeLessThan(-0.6);
      rig.world.free();
    }
  });
});

describe('a vehicle in deep water (bug 151)', () => {
  it('drowns, floats a while, then sinks gently onto the bed, upright', async () => {
    for (const spec of Object.values(VEHICLE_SPECS)) {
      const rig = await rigOn(spec, bank(-4, 0, -0.5), 0, 0);
      drive(rig, 3, () => FULL, lucky);
      expect(rig.wade.band).toBe('deep');
      expect(rig.wade.engine).toMatchObject({ stalled: true, drowned: true });
      // Afloat: well off the bed.
      expect(rig.chassis.translation().y).toBeGreaterThan(-3.5);
      let fastest = 0;
      for (let second = 0; second < 32; second += 1) {
        drive(rig, 1, () => FULL, lucky);
        fastest = Math.max(fastest, Math.abs(rig.chassis.linvel().y));
      }
      // Gently: never faster than a slow fall, and at rest on the bed at the end.
      expect(fastest).toBeLessThan(1.5);
      expect(rig.chassis.translation().y).toBeLessThan(-3.85);
      expect(rig.chassis.translation().y).toBeGreaterThan(-4.05);
      const turn = rig.chassis.rotation();
      expect(1 - 2 * (turn.x * turn.x + turn.z * turn.z)).toBeGreaterThan(0.95);
      expect(rig.wade.engine.stalled).toBe(true);
      rig.world.free();
    }
  }, 60_000);
});
