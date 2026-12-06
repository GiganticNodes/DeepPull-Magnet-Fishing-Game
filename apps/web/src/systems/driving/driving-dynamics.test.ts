import { describe, expect, it } from 'vitest';

import { loadRapier, type Rapier, type RapierWorld } from '../../engine/physics/rapier.ts';
import type { MoveAxes } from '../input/input.ts';
import { DIRECTION_CHANGE_SPEED, driveCommand, steerToward, throttleOf } from './handling.ts';
import {
  CHASSIS_LINEAR_DAMPING,
  SURFACE_GRIP,
  createDrivetrain,
  stepDrivetrain,
  toKmh,
  type Drivetrain,
  type SurfaceGrip,
} from './powertrain.ts';
import { headingOfRotation, uprightOfRotation } from './route.ts';
import { bumpsAt, withPatches } from './surface.ts';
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

/**
 * The four vehicles on Rapier's ray cast vehicle controller (ADR 0006), with the hull, the mass,
 * the damping, and the wheels of `DrivenVehicle` and the step of `vehicle-step.ts`, on a long
 * flat runway: the new top speeds are reached and held, a full turn at the top speed bends the
 * path without rolling the vehicle over, the brakes stop it, and a thin fence stops it too.
 */

const STEP = 1 / 60;
/** `ANGULAR_DAMPING` of `DrivenVehicle`. */
const ANGULAR_DAMPING = 1.2;
const HULL_INSET = 0.05;
const RUNWAY = 1_500;
/** The runway's patches and bumps are those of a field this far east of it. */
const FIELD_OFFSET = 9_000;

interface Rig {
  readonly R: Rapier;
  readonly world: RapierWorld;
  readonly chassis: ReturnType<RapierWorld['createRigidBody']>;
  readonly controller: VehicleController;
  /** The gearbox, kept from one run to the next like the vehicle's machine. */
  readonly drivetrain: Drivetrain;
}

async function rigFor(spec: VehicleSpec, fenceAt?: number): Promise<Rig> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -GRAVITY, z: 0 });
  world.timestep = STEP;
  world.createCollider(
    R.ColliderDesc.cuboid(RUNWAY, 0.5, RUNWAY).setTranslation(0, -0.5, RUNWAY - 50),
  );
  if (fenceAt !== undefined) {
    // A fence panel's rail: 5 cm thick, across the runway.
    world.createCollider(R.ColliderDesc.cuboid(20, 0.6, 0.025).setTranslation(0, 0.6, fenceAt));
  }
  const mass = hullMass(spec);
  const hullCenter = spec.clearance + spec.hullHeight / 2;
  const chassis = world.createRigidBody(
    R.RigidBodyDesc.dynamic()
      .setTranslation(0, 0.02, 0)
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
  return { R, world, chassis, controller, drivetrain: createDrivetrain() };
}

interface Trace {
  readonly topSpeed: number;
  readonly lowestUpright: number;
  readonly endSpeed: number;
  readonly heading: number;
  readonly z: number;
  /** Seconds to reach each km/h asked for, Infinity if never. */
  readonly reach: (kmh: number) => number;
  /** Speed every tenth of a second, m/s. */
  readonly samples: readonly number[];
}

/** Drives the rig for some seconds with the input of each moment, as `vehicle-step.ts` does. */
function run(
  rig: Rig,
  spec: VehicleSpec,
  seconds: number,
  input: (time: number, speed: number) => MoveAxes,
  ground: SurfaceGrip = SURFACE_GRIP.asphalt,
): Trace {
  const { world, chassis, controller, drivetrain } = rig;
  const wheels = wheelPlacements(spec);
  let steering = 0;
  let topSpeed = 0;
  let lowestUpright = 1;
  const reached = new Map<number, number>();
  const samples: number[] = [];
  const steps = Math.round(seconds / STEP);
  for (let index = 0; index < steps; index += 1) {
    const time = index * STEP;
    const speed = controller.currentVehicleSpeed();
    const axes = input(time, speed);
    // The same calls as `vehicle-step.ts`: the ground with its patches and bumps (a field far
    // from Town, where the runway lies), then the gearbox, then the grip of the tires.
    const at = chassis.translation();
    const x = at.x + FIELD_OFFSET;
    const here = withPatches(ground, x, at.z);
    stepDrivetrain(
      drivetrain,
      spec,
      speed,
      throttleOf(axes),
      here,
      DIRECTION_CHANGE_SPEED,
      STEP,
      bumpsAt(x, at.z),
    );
    setGroundSlip(controller, spec, wheels.length, drivetrain.slip);
    const command = driveCommand(spec, axes, speed, STEP, drivetrain);
    steering = steerToward(steering, command.steering, spec.steerRate, STEP);
    applyCommand(controller, wheels, command, steering);
    controller.updateVehicle(STEP);
    world.step();
    topSpeed = Math.max(topSpeed, speed);
    if (index % 6 === 0) samples.push(speed);
    lowestUpright = Math.min(lowestUpright, uprightOfRotation(chassis.rotation()));
    const kmh = Math.floor(toKmh(speed));
    for (let mark = 10; mark <= kmh; mark += 10) {
      if (!reached.has(mark)) reached.set(mark, time);
    }
  }
  return {
    topSpeed,
    lowestUpright,
    endSpeed: controller.currentVehicleSpeed(),
    heading: headingOfRotation(chassis.rotation()),
    z: chassis.translation().z,
    reach: (kmh) => reached.get(kmh) ?? Infinity,
    samples,
  };
}

const FULL: MoveAxes = { x: 0, y: 1 };
const CLASSES = [1, 2, 3, 4] as const;
/** Seconds each class may take to get near its top speed. */
const RUN_UP: Readonly<Record<(typeof CLASSES)[number], number>> = { 1: 40, 2: 40, 3: 70, 4: 90 };

describe('driving at the new top speeds on Rapier', () => {
  it.each(CLASSES)(
    'class %i reaches and holds its top speed on level asphalt',
    async (kind) => {
      const spec = VEHICLE_SPECS[kind];
      const rig = await rigFor(spec);
      const trace = run(rig, spec, RUN_UP[kind], () => FULL);
      expect(trace.topSpeed).toBeGreaterThan(spec.topSpeed * 0.95);
      expect(trace.topSpeed).toBeLessThan(spec.topSpeed * 1.02);
      expect(trace.lowestUpright).toBeGreaterThan(0.98);
      rig.world.free();
    },
    60_000,
  );

  it.each(CLASSES)(
    'class %i bends at the top speed under full steering without tipping',
    async (kind) => {
      const spec = VEHICLE_SPECS[kind];
      const rig = await rigFor(spec);
      const runUp = run(rig, spec, RUN_UP[kind], () => FULL);
      expect(runUp.endSpeed).toBeGreaterThan(spec.topSpeed * 0.9);
      // Five seconds of full lock to the left with the throttle held, then a slalom.
      const turn = run(rig, spec, 5, () => ({ x: -1, y: 1 }));
      expect(turn.lowestUpright).toBeGreaterThan(0.9);
      expect(Math.abs(turn.heading - runUp.heading)).toBeGreaterThan(0.3);
      const slalom = run(rig, spec, 6, (time) => ({
        x: Math.floor(time) % 2 === 0 ? 1 : -1,
        y: 1,
      }));
      expect(slalom.lowestUpright).toBeGreaterThan(0.9);
      rig.world.free();
    },
    60_000,
  );

  it('stops the car from 100 km/h within 50 m on the brakes', async () => {
    const spec = VEHICLE_SPECS[1];
    const rig = await rigFor(spec);
    run(rig, spec, 60, (_, speed) => (toKmh(speed) < 100 ? FULL : { x: 0, y: 0 }));
    const start = rig.chassis.translation().z;
    const speed = rig.controller.currentVehicleSpeed();
    expect(toKmh(speed)).toBeGreaterThan(95);
    const stop = run(rig, spec, 6, () => ({ x: 0, y: -1 }));
    expect(stop.lowestUpright).toBeGreaterThan(0.95);
    // Stopped (or about to reverse) within 50 m.
    expect(stop.z - start).toBeLessThan(50);
    rig.world.free();
  }, 60_000);

  it.each(CLASSES)(
    'class %i settles off the asphalt at a pace of its own that moves with the ground',
    async (kind) => {
      const spec = VEHICLE_SPECS[kind];
      const paces = [];
      for (const ground of [SURFACE_GRIP.gravel, SURFACE_GRIP.grass]) {
        const rig = await rigFor(spec);
        const trace = run(rig, spec, RUN_UP[kind] + 20, () => FULL, ground);
        const kmh = trace.samples.slice(-150).map(toKmh);
        const mean = kmh.reduce((sum, value) => sum + value, 0) / kmh.length;
        // Well under the road's top speed, never pinned: the last 15 s move by a few km/h.
        expect(mean).toBeLessThan(toKmh(spec.topSpeed) * 0.92);
        expect(mean).toBeGreaterThan(toKmh(spec.topSpeed) * 0.5);
        expect(Math.max(...kmh) - Math.min(...kmh)).toBeGreaterThan(1);
        expect(trace.lowestUpright).toBeGreaterThan(0.98);
        paces.push(mean);
        // A full turn on this ground bends the path without tipping the vehicle.
        const turn = run(rig, spec, 4, () => ({ x: -1, y: 1 }), ground);
        expect(turn.lowestUpright).toBeGreaterThan(0.9);
        rig.world.free();
      }
      const [gravel = 0, grass = 0] = paces;
      expect(grass).toBeLessThan(gravel - 5);
    },
    60_000,
  );

  it('runs the car into a thin fence at the top speed without passing through it', async () => {
    const spec = VEHICLE_SPECS[1];
    const fence = 1_000;
    const rig = await rigFor(spec, fence);
    const trace = run(rig, spec, 60, () => FULL);
    expect(trace.topSpeed).toBeGreaterThan(spec.topSpeed * 0.95);
    // The front of the car stays on the near side of the rail.
    expect(trace.z + spec.length / 2).toBeLessThan(fence + 0.2);
    rig.world.free();
  }, 60_000);
});
