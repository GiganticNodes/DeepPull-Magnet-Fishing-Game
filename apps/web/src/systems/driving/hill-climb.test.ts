import { describe, expect, it } from 'vitest';

import { quatFromEuler } from '../../engine/math/euler.ts';
import { loadRapier, type RapierWorld } from '../../engine/physics/rapier.ts';
import type { MoveAxes } from '../input/input.ts';
import { DIRECTION_CHANGE_SPEED, driveCommand, steerToward, throttleOf } from './handling.ts';
import { slopeOfRotation } from './hill.ts';
import {
  CHASSIS_LINEAR_DAMPING,
  HILL_RESERVE,
  SURFACE_GRIP,
  createDrivetrain,
  drivetrainAt,
  enginePull,
  launchPull,
  resistance,
  shiftCutPull,
  stepDrivetrain,
  toKmh,
  tractionLimit,
  type Drivetrain,
  type SurfaceGrip,
} from './powertrain.ts';
import { bumpsAt, withPatches } from './surface.ts';
import { applyCommand, setGroundSlip, setUpWheels } from './vehicle-controller.ts';
import {
  GRAVITY,
  VEHICLE_SPECS,
  hullMass,
  wheelPlacements,
  type VehicleSpec,
} from './vehicle-specs.ts';

/**
 * Climbing hills (bug 93: "uphill is far too heavy"). Before, every vehicle's pull at low and
 * middle speed was held to its level launch (`mass * acceleration`) in every gear, so on a climb
 * the engine's power went unused below about 45 km/h: the pickup crawled up a 30 % grass slope
 * at under 1 km/h and took 15 s to reach 35 km/h on 20 %. The low gears now bite on a climb
 * (`HILL_RESERVE`), large tires grip soft ground better, and the gearbox neither loses the climb
 * at an upshift nor hunts between gears. Gravity still acts once, in the physics world.
 *
 * The Rapier runs drive the four vehicles up a real tilted ground, with the hull, the mass, the
 * damping, and the wheels of `DrivenVehicle` and the calls of `vehicle-step.ts` (the slope read
 * from the chassis each step).
 */

const STEP = 1 / 60;
/** `ANGULAR_DAMPING` of `DrivenVehicle`. */
const ANGULAR_DAMPING = 1.2;
const HULL_INSET = 0.05;
/** The ramp's patches and bumps are those of a field this far east of it. */
const FIELD_OFFSET = 9_000;
const FULL: MoveAxes = { x: 0, y: 1 };
const NONE: MoveAxes = { x: 0, y: 0 };

/** A point of the ramp's own frame (x across, y up from its surface, z up the slope) in the world. */
function onRamp(angle: number, x: number, y: number, z: number) {
  // The ramp is the level ground turned about +X by -angle: +Z climbs.
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x, y: y * cos + z * sin, z: -y * sin + z * cos };
}

interface Climb {
  /** km/h every tenth of a second. */
  readonly kmh: readonly number[];
  /** The gear every tenth of a second. */
  readonly gears: readonly number[];
  /** km/h at a time, seconds. */
  readonly at: (seconds: number) => number;
  /** The slope the chassis read at the end. */
  readonly slope: number;
}

/**
 * Drives a vehicle up a ramp of `grade` (rise over run) on a ground: one second held on the
 * brakes, then full throttle for `seconds`, from a standstill or from `startKmh` up the slope.
 */
async function climb(
  spec: VehicleSpec,
  grade: number,
  ground: SurfaceGrip,
  seconds: number,
  startKmh = 0,
  sample?: (time: number, speed: number, force: number, drivetrain: Drivetrain) => void,
): Promise<Climb> {
  const R = await loadRapier();
  const angle = Math.atan(grade);
  const world: RapierWorld = new R.World({ x: 0, y: -GRAVITY, z: 0 });
  world.timestep = STEP;
  const turn = quatFromEuler({ x: 0, y: 0, z: 0, w: 1 }, -angle, 0, 0, 'XYZ');
  const center = onRamp(angle, 0, -0.5, 1_200);
  world.createCollider(
    R.ColliderDesc.cuboid(40, 0.5, 1_300)
      .setTranslation(center.x, center.y, center.z)
      .setRotation(turn),
  );
  const mass = hullMass(spec);
  const hullCenter = spec.clearance + spec.hullHeight / 2;
  const start = onRamp(angle, 0, 0.02, 0);
  const chassis = world.createRigidBody(
    R.RigidBodyDesc.dynamic()
      .setTranslation(start.x, start.y, start.z)
      .setRotation(turn)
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
  const drivetrain = createDrivetrain();
  // Taking the wheel on a hill: the gearbox feels the slope at once (`switchBody`).
  drivetrain.slope = slopeOfRotation(chassis.rotation());
  const wheels = wheelPlacements(spec);
  let steering = 0;
  const kmh: number[] = [];
  const gears: number[] = [];
  const hold = Math.round(1 / STEP);
  const steps = hold + Math.round(seconds / STEP);
  for (let index = 0; index < steps; index += 1) {
    if (index === hold && startKmh > 0) {
      const up = onRamp(angle, 0, 0, startKmh / 3.6);
      chassis.setLinvel(up, true);
    }
    const driving = index >= hold;
    const axes = driving ? FULL : NONE;
    const speed = controller.currentVehicleSpeed();
    const at = chassis.translation();
    const x = at.x + FIELD_OFFSET;
    // The calls of `vehicle-step.ts`: the ground with its patches and bumps, the gearbox with
    // the slope read from the chassis, the grip of the tires, then the command.
    stepDrivetrain(
      drivetrain,
      spec,
      speed,
      throttleOf(axes),
      withPatches(ground, x, at.z),
      DIRECTION_CHANGE_SPEED,
      STEP,
      bumpsAt(x, at.z),
      0,
      slopeOfRotation(chassis.rotation()),
    );
    setGroundSlip(controller, spec, wheels.length, drivetrain.slip);
    const command = driveCommand(spec, axes, speed, STEP, drivetrain);
    steering = steerToward(steering, command.steering, spec.steerRate, STEP);
    applyCommand(controller, wheels, command, steering);
    controller.updateVehicle(STEP);
    world.step();
    if (driving) {
      const time = (index - hold) * STEP;
      sample?.(time, speed, command.engineForce * wheels.length, drivetrain);
      if ((index - hold) % 6 === 0) {
        kmh.push(toKmh(controller.currentVehicleSpeed()));
        gears.push(drivetrain.gear);
      }
    }
  }
  const slope = slopeOfRotation(chassis.rotation());
  world.free();
  return {
    kmh,
    gears,
    at: (time) => kmh[Math.min(kmh.length - 1, Math.round(time * 10))] ?? 0,
    slope,
  };
}

const CAR = VEHICLE_SPECS[1];
const PICKUP = VEHICLE_SPECS[2];
const TRUCK = VEHICLE_SPECS[3];
const CRANE = VEHICLE_SPECS[4];
const { grass, asphalt } = SURFACE_GRIP;

describe('the slope a vehicle stands on', () => {
  it('reads the climb along the nose from the body, positive nose up', () => {
    for (const heading of [0, 1.1, -2.4]) {
      for (const pitch of [-0.3, 0, 0.2]) {
        // The pose rotation of `vehicle-step.ts` (`rotationOf`).
        const q = quatFromEuler({ x: 0, y: 0, z: 0, w: 1 }, -pitch, heading, 0, 'YXZ');
        expect(slopeOfRotation(q)).toBeCloseTo(Math.sin(pitch), 9);
      }
    }
  });
});

describe('the low gears on a climb', () => {
  it('leave the level launch as it was and add the reserve only uphill', () => {
    for (const spec of [CAR, PICKUP, TRUCK, CRANE]) {
      expect(launchPull(spec, asphalt.traction)).toBeCloseTo(spec.mass * spec.acceleration, 6);
      // Downhill adds nothing; uphill adds the reserve's share of the weight's pull down the slope.
      expect(launchPull(spec, asphalt.traction, -0.2)).toBe(launchPull(spec, asphalt.traction));
      const up = launchPull(spec, asphalt.traction, 0.15);
      expect(up).toBeCloseTo(spec.mass * (spec.acceleration + HILL_RESERVE * GRAVITY * 0.15), 6);
      // The tires still cap it.
      expect(launchPull(spec, grass.traction, 0.6)).toBeCloseTo(
        tractionLimit(spec, grass.traction),
      );
    }
  });

  it('gives larger tires more bite on soft ground, and the same on asphalt', () => {
    expect(tractionLimit(CAR, grass.traction)).toBeCloseTo(grass.traction * CAR.mass * GRAVITY);
    let last = grass.traction;
    for (const spec of [PICKUP, TRUCK, CRANE]) {
      const share = tractionLimit(spec, grass.traction) / (spec.mass * GRAVITY);
      expect(share).toBeGreaterThan(last);
      expect(share).toBeLessThan(asphalt.traction);
      last = share;
      expect(tractionLimit(spec, asphalt.traction)).toBeCloseTo(
        asphalt.traction * spec.mass * GRAVITY,
      );
    }
  });

  it('never counts gravity in the drivetrain: the slope only raises the pull it may give', () => {
    for (const spec of [CAR, PICKUP, TRUCK, CRANE]) {
      for (const speed of [0, 3, 8, 15]) {
        const level = drivetrainAt(spec, speed);
        const hill = { ...level, slope: 0.25 };
        // The load is the same whatever the slope: no grade resistance in it.
        expect(resistance(spec, speed, hill)).toBe(resistance(spec, speed, level));
        const up = driveCommand(spec, FULL, speed, STEP, hill).engineForce;
        const flat = driveCommand(spec, FULL, speed, STEP, level).engineForce;
        expect(up).toBeGreaterThanOrEqual(flat);
        // Once the power over the speed is what holds the pull, the slope changes nothing.
        if (speed >= 15) expect(up).toBe(flat);
      }
    }
  });

  it('keeps the climb through an upshift, and the level shift cut as it was', () => {
    const pull = enginePull(PICKUP, 8, 2);
    expect(shiftCutPull(PICKUP, pull, 0)).toBeCloseTo(pull * 0.2);
    const hold = PICKUP.mass * GRAVITY * 0.2;
    expect(shiftCutPull(PICKUP, pull, 0.2)).toBeCloseTo(Math.min(pull, hold));
    expect(shiftCutPull(PICKUP, pull, 0.9)).toBe(pull);
  });
});

describe('climbing hills on Rapier', () => {
  it('lets the slope slow the vehicle once, through gravity on the chassis', async () => {
    const grade = 0.2;
    const sine = Math.sin(Math.atan(grade));
    const samples: { time: number; speed: number; force: number }[] = [];
    const run = await climb(PICKUP, grade, asphalt, 6, 0, (time, speed, force, drivetrain) => {
      if (drivetrain.shift <= 0) samples.push({ time, speed, force });
    });
    // The body leans a little more than the ground under the pull (the springs squat).
    expect(Math.abs(run.slope - sine)).toBeLessThan(0.02);
    // Between 1 s and 4 s (no shift under way at either end): the speed gained matches the net
    // engine force less gravity's pull down the slope (and the chassis damping), not twice it.
    const first = samples.find((s) => s.time >= 1);
    const last = samples.find((s) => s.time >= 1.5);
    expect(first).toBeDefined();
    expect(last).toBeDefined();
    if (first === undefined || last === undefined) return;
    const between = samples.filter((s) => s.time >= first.time && s.time < last.time);
    const force = between.reduce((sum, s) => sum + s.force, 0) / Math.max(1, between.length);
    const expected =
      force / PICKUP.mass -
      GRAVITY * sine -
      (CHASSIS_LINEAR_DAMPING * (first.speed + last.speed)) / 2;
    const measured = (last.speed - first.speed) / (last.time - first.time);
    expect(Math.abs(measured - expected)).toBeLessThan(0.35);
  }, 60_000);

  it('climbs a 20 % grass hill with the pickup at 30 to 50 km/h in a low gear', async () => {
    const run = await climb(PICKUP, 0.2, grass, 15);
    expect(run.at(4)).toBeGreaterThan(25);
    expect(run.at(6)).toBeGreaterThan(32);
    const settled = run.kmh.slice(-50);
    expect(Math.min(...settled)).toBeGreaterThan(38);
    expect(Math.max(...settled)).toBeLessThan(52);
    expect(Math.max(...run.gears)).toBeLessThanOrEqual(3);
    // A run-up carries the pace onto the hill.
    const runUp = await climb(PICKUP, 0.2, grass, 10, 55);
    expect(Math.min(...runUp.kmh)).toBeGreaterThan(44);
  }, 60_000);

  // Floors at 10 s from a standstill, km/h, per vehicle, ground, and grade (rise over run): every
  // climb of the region's normal hills (up to about 30 %) keeps going instead of crawling.
  const FLOORS: readonly (readonly [VehicleSpec, string, SurfaceGrip, number, number])[] = [
    [CAR, 'car', grass, 0.1, 42],
    [CAR, 'car', grass, 0.2, 28],
    [CAR, 'car', grass, 0.25, 18],
    [CAR, 'car', asphalt, 0.3, 42],
    [PICKUP, 'pickup', grass, 0.1, 45],
    [PICKUP, 'pickup', grass, 0.3, 32],
    [PICKUP, 'pickup', grass, 0.35, 26],
    [PICKUP, 'pickup', asphalt, 0.3, 42],
    [TRUCK, 'heavy truck', grass, 0.2, 20],
    [TRUCK, 'heavy truck', grass, 0.3, 14],
    [TRUCK, 'heavy truck', asphalt, 0.3, 20],
    [CRANE, 'crane truck', grass, 0.15, 13],
    [CRANE, 'crane truck', asphalt, 0.2, 18],
    [CRANE, 'crane truck', asphalt, 0.3, 14],
  ];

  it.each(FLOORS)(
    'drives the %s up %s at grade %f faster than the floor at 10 s',
    async (spec, _name, ground, grade, floor) => {
      const run = await climb(spec, grade, ground, 10);
      expect(run.at(10)).toBeGreaterThan(floor);
      // Never rolls back once it pulls away.
      expect(Math.min(...run.kmh.slice(10))).toBeGreaterThan(0);
    },
    60_000,
  );

  it.each([
    [TRUCK, 'heavy truck', grass, 0.3],
    [CRANE, 'crane truck', grass, 0.2],
    [CRANE, 'crane truck', asphalt, 0.3],
    [PICKUP, 'pickup', grass, 0.35],
  ] as const)(
    'never hunts between gears with the %s up %s at grade %f',
    async (spec, _name, ground, grade) => {
      const run = await climb(spec, grade, ground, 15);
      for (let index = 1; index < run.gears.length; index += 1) {
        expect(run.gears[index]).toBeGreaterThanOrEqual(run.gears[index - 1] ?? 1);
      }
    },
    60_000,
  );

  it('still feels the hill: steeper climbs settle slower', async () => {
    const paces: number[] = [];
    for (const grade of [0, 0.15, 0.3]) {
      const run = await climb(PICKUP, grade, grass, 20);
      const kmh = run.kmh.slice(-50);
      paces.push(kmh.reduce((sum, value) => sum + value, 0) / kmh.length);
    }
    const [level = 0, middle = 0, steep = 0] = paces;
    expect(middle).toBeLessThan(level - 8);
    expect(steep).toBeLessThan(middle - 4);
  }, 60_000);
});
