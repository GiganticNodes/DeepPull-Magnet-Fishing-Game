import { describe, expect, it } from 'vitest';

import { DIRECTION_CHANGE_SPEED, driveCommand } from './handling.ts';
import {
  CHASSIS_LINEAR_DAMPING,
  SURFACE_GRIP,
  coastDeceleration,
  createDrivetrain,
  enginePull,
  gearFor,
  gearLabel,
  gearTop,
  governor,
  steerLimit,
  stepDrivetrain,
  toKmh,
  torqueShape,
  type Drivetrain,
  type SurfaceGrip,
} from './powertrain.ts';
import { GRAVITY, VEHICLE_SPECS, wheelbase, type VehicleSpec } from './vehicle-specs.ts';

const STEP = 1 / 60;
const CAR = VEHICLE_SPECS[1];
const PICKUP = VEHICLE_SPECS[2];
const TRUCK = VEHICLE_SPECS[3];
const CRANE = VEHICLE_SPECS[4];
const ALL = [CAR, PICKUP, TRUCK, CRANE];

interface Run {
  /** Speed at each whole second, m/s. */
  readonly speeds: number[];
  readonly drivetrain: Drivetrain;
  /** Seconds to reach each km/h asked for, Infinity if never. */
  readonly reach: (kmh: number) => number;
}

/**
 * Drives a vehicle in a straight line as the physics step does, with the longitudinal forces
 * alone (the wheels' force or brake, gravity along a grade, and the chassis damping): the shape
 * of the speed curve without a Rapier world. `grade` is the rise over the run, uphill positive.
 */
function drive(
  spec: VehicleSpec,
  seconds: number,
  options: {
    readonly throttle?: number;
    readonly start?: number;
    readonly grade?: number;
    readonly ground?: SurfaceGrip;
  } = {},
): Run {
  const throttle = options.throttle ?? 1;
  const ground = options.ground ?? SURFACE_GRIP.asphalt;
  const slope = Math.atan(options.grade ?? 0);
  const wheels = spec.axles.length * 2;
  const drivetrain = createDrivetrain();
  drivetrain.topShare = ground.topShare;
  drivetrain.rolling = ground.rolling;
  let speed = options.start ?? 0;
  const speeds = [speed];
  const reached = new Map<number, number>();
  const steps = Math.round(seconds / STEP);
  for (let index = 1; index <= steps; index += 1) {
    stepDrivetrain(drivetrain, spec, speed, throttle, ground, DIRECTION_CHANGE_SPEED, STEP);
    const command = driveCommand(spec, { x: 0, y: throttle }, speed, STEP, drivetrain);
    const accel = (command.engineForce * wheels) / spec.mass - GRAVITY * Math.sin(slope);
    speed += accel * STEP;
    // A brake impulse stops the wheels at most: it never pushes back.
    const braking = (command.brake * wheels) / spec.mass;
    if (braking > 0) speed = Math.sign(speed) * Math.max(0, Math.abs(speed) - braking);
    speed /= 1 + STEP * CHASSIS_LINEAR_DAMPING;
    if (index % 60 === 0) speeds.push(speed);
    const kmh = Math.floor(toKmh(speed));
    for (let mark = 10; mark <= kmh; mark += 10) {
      if (!reached.has(mark)) reached.set(mark, index * STEP);
    }
  }
  return { speeds, drivetrain, reach: (kmh) => reached.get(kmh) ?? Infinity };
}

describe('drivetrain units', () => {
  it('converts m/s to km/h', () => {
    expect(toKmh(10)).toBeCloseTo(36);
    expect(toKmh(-5)).toBeCloseTo(-18);
  });

  it('gives every vehicle a top speed of a real road vehicle, the trucks lower', () => {
    expect(toKmh(CAR.topSpeed)).toBeGreaterThanOrEqual(90);
    expect(toKmh(CAR.topSpeed)).toBeLessThanOrEqual(120);
    expect(toKmh(PICKUP.topSpeed)).toBeGreaterThanOrEqual(90);
    expect(TRUCK.topSpeed).toBeLessThan(PICKUP.topSpeed);
    expect(CRANE.topSpeed).toBeLessThan(TRUCK.topSpeed);
    for (const spec of ALL) {
      expect(spec.gears.at(-1)).toBe(1);
      expect([...spec.gears].sort((a, b) => a - b)).toEqual(spec.gears);
    }
  });
});

describe('engine pull', () => {
  it('peaks the torque past the middle of a gear and fades toward the limiter', () => {
    expect(torqueShape(0.65)).toBeCloseTo(1);
    expect(torqueShape(1)).toBeLessThan(torqueShape(0.8));
    expect(torqueShape(0.45)).toBeLessThan(1);
    // The clutch slips at a launch: never less than at the lowest counted revs.
    expect(torqueShape(0)).toBe(torqueShape(0.45));
  });

  it('pulls hardest at the launch, then less as the power runs out', () => {
    for (const spec of ALL) {
      const launch = enginePull(spec, 0, 1);
      expect(launch / spec.mass).toBeGreaterThan(spec.acceleration * 0.9);
      expect(launch / spec.mass).toBeLessThanOrEqual(spec.acceleration);
      const half = enginePull(spec, spec.topSpeed * 0.5, gearFor(spec, spec.topSpeed * 0.5));
      const near = enginePull(spec, spec.topSpeed * 0.9, gearFor(spec, spec.topSpeed * 0.9));
      expect(half).toBeLessThanOrEqual(spec.mass * spec.acceleration);
      expect(near).toBeLessThan(half * 0.75);
    }
  });

  it('stops pulling at the governed speed', () => {
    expect(governor(10, 30)).toBe(1);
    expect(governor(30, 30)).toBe(0);
    expect(governor(31, 30)).toBe(0);
    expect(enginePull(CAR, CAR.topSpeed, CAR.gears.length)).toBe(0);
    // On grass the governor holds the speed lower.
    const grass = SURFACE_GRIP.grass.topShare;
    expect(enginePull(CAR, CAR.topSpeed * grass, CAR.gears.length, grass)).toBe(0);
  });

  it('gives a heavy truck less pull for its weight than the small car', () => {
    expect(enginePull(TRUCK, 0, 1) / TRUCK.mass).toBeLessThan(enginePull(CAR, 0, 1) / CAR.mass);
    expect(enginePull(CRANE, 10, 3) / CRANE.mass).toBeLessThan(enginePull(CAR, 10, 2) / CAR.mass);
  });
});

describe('gearbox', () => {
  it('picks the gear that holds a speed', () => {
    expect(gearFor(CAR, 0)).toBe(1);
    expect(gearFor(CAR, gearTop(CAR, 2) * 0.9)).toBe(2);
    expect(gearFor(CAR, CAR.topSpeed)).toBe(CAR.gears.length);
    expect(gearFor(TRUCK, TRUCK.topSpeed)).toBe(6);
  });

  it('shifts up at the end of a gear with a short cut of the power, and down later', () => {
    const drivetrain = createDrivetrain();
    const asphalt = SURFACE_GRIP.asphalt;
    stepDrivetrain(drivetrain, CAR, gearTop(CAR, 1) * 0.97, 1, asphalt, 0.8, STEP);
    expect(drivetrain.gear).toBe(2);
    expect(drivetrain.shift).toBeCloseTo(CAR.shiftSeconds);
    // The cut lasts its seconds.
    for (let index = 0; index < Math.ceil(CAR.shiftSeconds / STEP); index += 1) {
      stepDrivetrain(drivetrain, CAR, gearTop(CAR, 1), 1, asphalt, 0.8, STEP);
    }
    expect(drivetrain.shift).toBe(0);
    // A little slower stays in second (hysteresis), much slower goes back to first.
    stepDrivetrain(drivetrain, CAR, gearTop(CAR, 1) * 0.8, 0, asphalt, 0.8, STEP);
    expect(drivetrain.gear).toBe(2);
    stepDrivetrain(drivetrain, CAR, gearTop(CAR, 1) * 0.5, 0, asphalt, 0.8, STEP);
    expect(drivetrain.gear).toBe(1);
    expect(drivetrain.shift).toBe(0);
  });

  it('engages reverse the way the lamps read it, and shows the gear', () => {
    const drivetrain = createDrivetrain();
    const asphalt = SURFACE_GRIP.asphalt;
    expect(gearLabel(drivetrain)).toBe('1');
    stepDrivetrain(drivetrain, CAR, 0.2, -1, asphalt, 0.8, STEP);
    expect(gearLabel(drivetrain)).toBe('R');
    // Rolling back with nothing pressed keeps reverse; forward drives on.
    stepDrivetrain(drivetrain, CAR, -2, 0, asphalt, 0.8, STEP);
    expect(drivetrain.reverse).toBe(true);
    stepDrivetrain(drivetrain, CAR, -0.5, 1, asphalt, 0.8, STEP);
    expect(gearLabel(drivetrain)).toBe('1');
  });

  it('eases the felt ground toward the ground under the vehicle', () => {
    const drivetrain = createDrivetrain();
    stepDrivetrain(drivetrain, CAR, 20, 1, SURFACE_GRIP.grass, 0.8, STEP);
    expect(drivetrain.topShare).toBeLessThan(1);
    expect(drivetrain.topShare).toBeGreaterThan(0.95);
    for (let index = 0; index < 180; index += 1) {
      stepDrivetrain(drivetrain, CAR, 20, 1, SURFACE_GRIP.grass, 0.8, STEP);
    }
    expect(drivetrain.topShare).toBeCloseTo(SURFACE_GRIP.grass.topShare, 2);
    expect(drivetrain.rolling).toBeCloseTo(SURFACE_GRIP.grass.rolling, 3);
  });
});

describe('speed curve', () => {
  it('accelerates the car hard at first, then tapers toward its top speed', () => {
    const run = drive(CAR, 40);
    const gains = run.speeds.slice(1).map((speed, index) => speed - (run.speeds[index] ?? 0));
    // Strong at first (more than 3 m/s each second), small near the top.
    expect(gains[0]).toBeGreaterThan(3);
    expect(gains[20] ?? 0).toBeLessThan(1);
    // 0 to 100 km/h in a small car's time, and the top speed reached, never passed.
    expect(run.reach(100)).toBeGreaterThan(7);
    expect(run.reach(100)).toBeLessThan(15);
    const top = Math.max(...run.speeds);
    expect(top).toBeGreaterThan(CAR.topSpeed * 0.97);
    expect(top).toBeLessThan(CAR.topSpeed * 1.01);
  });

  it('shifts through every gear on the way up', () => {
    expect(drive(CAR, 40).drivetrain.gear).toBe(CAR.gears.length);
    expect(drive(TRUCK, 60).drivetrain.gear).toBe(TRUCK.gears.length);
  });

  it('lets each vehicle keep its character: the heavier, the slower to pull away', () => {
    const times = ALL.map((spec) => drive(spec, 60).reach(60));
    expect(times[0]).toBeLessThan(times[2] ?? 0);
    expect(times[2]).toBeLessThan(times[3] ?? 0);
    expect(times[1]).toBeLessThan(times[2] ?? 0);
    // Even the crane truck gets to 60 km/h within half a minute.
    expect(times[3]).toBeLessThan(30);
    for (const spec of ALL) {
      const top = Math.max(...drive(spec, 90).speeds);
      expect(top).toBeGreaterThan(spec.topSpeed * 0.95);
      expect(top).toBeLessThan(spec.topSpeed * 1.01);
    }
  });

  it('loses speed uphill and gains it downhill', () => {
    // A steep climb for the car, a moderate one for the trucks, which feel any hill.
    const climbs = [
      [CAR, 0.12],
      [TRUCK, 0.06],
      [CRANE, 0.05],
    ] as const;
    for (const [spec, grade] of climbs) {
      const level = drive(spec, 60);
      const uphill = drive(spec, 60, { grade });
      expect(uphill.speeds.at(-1)).toBeLessThan((level.speeds.at(-1) ?? 0) * 0.9);
      expect(uphill.reach(50)).toBeGreaterThan(level.reach(50) * 1.3);
    }
    for (const spec of [CAR, TRUCK]) {
      // Rolling down a long hill with nothing pressed, from 60 km/h.
      const start = 60 / 3.6;
      const down = drive(spec, 20, { throttle: 0, start, grade: -0.1 }).speeds.at(-1) ?? 0;
      expect(down).toBeGreaterThan(start);
      // At full throttle downhill it runs past the governor, but the brakes cap it.
      const fast = drive(spec, 90, { grade: -0.12 }).speeds;
      expect(Math.max(...fast)).toBeGreaterThan(spec.topSpeed);
      expect(Math.max(...fast)).toBeLessThan(spec.topSpeed * 1.22);
    }
  });

  it('is slower on grass and gravel than on asphalt', () => {
    const asphalt = Math.max(...drive(CAR, 60).speeds);
    const gravel = Math.max(...drive(CAR, 60, { ground: SURFACE_GRIP.gravel }).speeds);
    const grass = Math.max(...drive(CAR, 60, { ground: SURFACE_GRIP.grass }).speeds);
    expect(gravel).toBeLessThan(asphalt * 0.82);
    expect(grass).toBeLessThan(asphalt * 0.57);
    expect(grass).toBeGreaterThan(asphalt * 0.45);
  });

  it('coasts down with engine braking and drag, and stops hard on the brakes', () => {
    const start = 100 / 3.6;
    const drivetrain = createDrivetrain();
    drivetrain.gear = CAR.gears.length;
    const coast = coastDeceleration(CAR, start, drivetrain) + CHASSIS_LINEAR_DAMPING * start;
    expect(coast).toBeGreaterThan(0.6);
    expect(coast).toBeLessThan(1.8);
    const coasted = drive(CAR, 5, { throttle: 0, start }).speeds.at(-1) ?? 0;
    expect(coasted).toBeLessThan(start - 3);
    expect(coasted).toBeGreaterThan(start - 9);
    // From 100 km/h to a stop within 50 m.
    const braked = drive(CAR, 3.3, { throttle: -1, start });
    expect(braked.speeds.at(-1)).toBeLessThan(1);
    expect(CAR.braking).toBeGreaterThan(9);
  });
});

describe('steering at speed', () => {
  it('gives the full lock at walking pace and less as the speed grows', () => {
    const base = wheelbase(CAR);
    expect(steerLimit(CAR, base, 0)).toBe(CAR.maxSteer);
    expect(steerLimit(CAR, base, 3)).toBe(CAR.maxSteer);
    expect(steerLimit(CAR, base, 30)).toBeLessThan(0.05);
    expect(steerLimit(CAR, base, 15)).toBeGreaterThan(steerLimit(CAR, base, 30));
  });

  it('never asks for a bend past the tipping point of the vehicle', () => {
    for (const spec of ALL) {
      const base = wheelbase(spec);
      const tipping = (spec.track / 2 / spec.wheelRadius) * GRAVITY;
      expect(spec.cornerGrip).toBeLessThan(tipping * 0.65);
      for (const speed of [8, 15, 25, spec.topSpeed * 1.2]) {
        const angle = steerLimit(spec, base, speed);
        const lateral = (speed * speed * Math.tan(angle)) / base;
        expect(lateral).toBeLessThanOrEqual(spec.cornerGrip + 1e-6);
      }
    }
  });

  it('steers through the drive command with that limit', () => {
    const command = driveCommand(CAR, { x: 1, y: 1 }, 30, STEP);
    expect(command.steering).toBeLessThan(0);
    expect(Math.abs(command.steering)).toBeCloseTo(steerLimit(CAR, wheelbase(CAR), 30));
  });
});
