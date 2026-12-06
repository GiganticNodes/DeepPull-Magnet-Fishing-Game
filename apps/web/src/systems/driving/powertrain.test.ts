import { describe, expect, it } from 'vitest';

import { DIRECTION_CHANGE_SPEED, driveCommand } from './handling.ts';
import {
  CHASSIS_LINEAR_DAMPING,
  FREE_REV_KNEE,
  SURFACE_GRIP,
  coastDeceleration,
  createDrivetrain,
  enginePull,
  freeSpeed,
  gearFor,
  gearLabel,
  gearTop,
  levelRoadLoad,
  revFade,
  reverseFreeSpeed,
  reversePull,
  steerLimit,
  stepDrivetrain,
  tractionLimit,
  toKmh,
  torqueShape,
  type Drivetrain,
  type SurfaceGrip,
} from './powertrain.ts';
import { bumpsAt, withPatches } from './surface.ts';
import { GRAVITY, VEHICLE_SPECS, wheelbase, type VehicleSpec } from './vehicle-specs.ts';
import { headwindAt } from './wind.ts';

const STEP = 1 / 60;
const CAR = VEHICLE_SPECS[1];
const PICKUP = VEHICLE_SPECS[2];
const TRUCK = VEHICLE_SPECS[3];
const CRANE = VEHICLE_SPECS[4];
const ALL = [CAR, PICKUP, TRUCK, CRANE];

interface Run {
  /** Speed at each whole second, m/s. */
  readonly speeds: number[];
  /** Speed every tenth of a second, m/s. */
  readonly samples: number[];
  readonly drivetrain: Drivetrain;
  /** Seconds to reach each km/h asked for, Infinity if never. */
  readonly reach: (kmh: number) => number;
}

/**
 * Drives a vehicle in a straight line as the physics step does, with the longitudinal forces
 * alone (the wheels' force or brake, gravity along a grade, and the chassis damping): the shape
 * of the speed curve without a Rapier world. `grade` is the rise over the run, uphill positive.
 * With `field`, the ground has its patches and bumps along a straight line (as `vehicle-step.ts`
 * reads them in the world), starting at that point and heading along +X. `wind` is a steady wind
 * on the nose, m/s; with `breeze` the vehicle meets the gusts of `wind.ts` along +X from `field`
 * (or the origin) instead.
 */
function drive(
  spec: VehicleSpec,
  seconds: number,
  options: {
    readonly throttle?: number;
    readonly start?: number;
    readonly grade?: number;
    readonly ground?: SurfaceGrip;
    readonly field?: { readonly x: number; readonly z: number };
    readonly wind?: number;
    readonly breeze?: boolean;
  } = {},
): Run {
  const throttle = options.throttle ?? 1;
  const ground = options.ground ?? SURFACE_GRIP.asphalt;
  const slope = Math.atan(options.grade ?? 0);
  const wheels = spec.axles.length * 2;
  const drivetrain = createDrivetrain();
  Object.assign(drivetrain, {
    rolling: ground.rolling,
    roughness: ground.roughness,
    traction: ground.traction,
    slip: ground.slip,
  });
  let speed = options.start ?? 0;
  let meters = 0;
  const speeds = [speed];
  const samples = [speed];
  const reached = new Map<number, number>();
  const steps = Math.round(seconds / STEP);
  for (let index = 1; index <= steps; index += 1) {
    const { field } = options;
    const x = (field?.x ?? 0) + meters;
    const z = field?.z ?? 0;
    const wind =
      options.breeze === true ? headwindAt(x, z, Math.PI / 2, index * STEP) : options.wind;
    const here = field === undefined ? ground : withPatches(ground, x, z);
    const bumps = field === undefined ? 1 : bumpsAt(x, z);
    stepDrivetrain(
      drivetrain,
      spec,
      speed,
      throttle,
      here,
      DIRECTION_CHANGE_SPEED,
      STEP,
      bumps,
      wind ?? 0,
    );
    const command = driveCommand(spec, { x: 0, y: throttle }, speed, STEP, drivetrain);
    const accel = (command.engineForce * wheels) / spec.mass - GRAVITY * Math.sin(slope);
    speed += accel * STEP;
    // A brake impulse stops the wheels at most: it never pushes back.
    const braking = (command.brake * wheels) / spec.mass;
    if (braking > 0) speed = Math.sign(speed) * Math.max(0, Math.abs(speed) - braking);
    speed /= 1 + STEP * CHASSIS_LINEAR_DAMPING;
    meters += speed * STEP;
    if (index % 60 === 0) speeds.push(speed);
    if (index % 6 === 0) samples.push(speed);
    const kmh = Math.floor(toKmh(speed));
    for (let mark = 10; mark <= kmh; mark += 10) {
      if (!reached.has(mark)) reached.set(mark, index * STEP);
    }
  }
  return { speeds, samples, drivetrain, reach: (kmh) => reached.get(kmh) ?? Infinity };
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

  it('fades the pull smoothly toward the free revs instead of cutting it at a governor', () => {
    expect(revFade(10, 30)).toBe(1);
    expect(revFade(30 * FREE_REV_KNEE, 30)).toBe(1);
    expect(revFade(30, 30)).toBe(0);
    expect(revFade(31, 30)).toBe(0);
    // Smooth: no step anywhere between the knee and the free revs.
    for (let speed = 30 * FREE_REV_KNEE; speed < 30; speed += 0.05) {
      expect(revFade(speed, 30) - revFade(speed + 0.05, 30)).toBeLessThan(0.02);
      expect(revFade(speed + 0.05, 30)).toBeLessThanOrEqual(revFade(speed, 30));
    }
    for (const spec of ALL) {
      // The engine still pulls at its top speed: there the pull meets the level road's load.
      const top = enginePull(spec, spec.topSpeed, spec.gears.length);
      expect(top).toBeGreaterThan(0);
      expect(top / levelRoadLoad(spec, spec.topSpeed)).toBeCloseTo(1, 6);
      // Its free revs lie past the top speed, so a descent or a tailwind runs on past it.
      expect(freeSpeed(spec)).toBeGreaterThan(spec.topSpeed * 1.05);
      expect(freeSpeed(spec)).toBeLessThan(spec.topSpeed * 1.25);
      // Reverse too: a short gear whose pull meets the load at the reverse speed.
      expect(reverseFreeSpeed(spec)).toBeGreaterThan(spec.reverseSpeed);
      const back = reversePull(spec, -spec.reverseSpeed, SURFACE_GRIP.asphalt.traction);
      expect(back / levelRoadLoad(spec, spec.reverseSpeed)).toBeCloseTo(1, 6);
    }
    // Off the asphalt the engine still pulls at any speed under the top: no lower cap there.
    for (const ground of [SURFACE_GRIP.gravel, SURFACE_GRIP.grass]) {
      for (const share of [0.5, 0.55, 0.6, 0.8, 0.9]) {
        const speed = CAR.topSpeed * share;
        expect(enginePull(CAR, speed, gearFor(CAR, speed), ground.traction)).toBeGreaterThan(500);
      }
    }
  });

  it('launches with less pull where the tires slip, the light car most', () => {
    const grass = SURFACE_GRIP.grass.traction;
    expect(enginePull(CAR, 0, 1, grass)).toBeLessThan(enginePull(CAR, 0, 1) * 0.95);
    expect(enginePull(CAR, 0, 1, grass) / enginePull(CAR, 0, 1)).toBeCloseTo(
      tractionLimit(CAR, grass) / (CAR.mass * CAR.acceleration),
      6,
    );
    // The trucks' launch is held by their engines, not the grass.
    expect(enginePull(CRANE, 0, 1, grass) / enginePull(CRANE, 0, 1)).toBeCloseTo(1, 6);
    expect(drive(CAR, 20, { ground: SURFACE_GRIP.grass }).reach(30)).toBeGreaterThan(
      drive(CAR, 20).reach(30),
    );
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

  it('eases the felt ground toward the ground under the vehicle, the bumps at once', () => {
    const drivetrain = createDrivetrain();
    const { grass } = SURFACE_GRIP;
    stepDrivetrain(drivetrain, CAR, 20, 1, grass, 0.8, STEP, 1.3);
    expect(drivetrain.roughness).toBeGreaterThan(0);
    expect(drivetrain.roughness).toBeLessThan(grass.roughness * 0.1);
    expect(drivetrain.traction).toBeLessThan(SURFACE_GRIP.asphalt.traction);
    expect(drivetrain.bumps).toBe(1.3);
    for (let index = 0; index < 180; index += 1) {
      stepDrivetrain(drivetrain, CAR, 20, 1, grass, 0.8, STEP);
    }
    expect(drivetrain.rolling).toBeCloseTo(grass.rolling, 3);
    expect(drivetrain.roughness).toBeCloseTo(grass.roughness, 4);
    expect(drivetrain.traction).toBeCloseTo(grass.traction, 2);
    expect(drivetrain.slip).toBeCloseTo(grass.slip, 2);
    expect(drivetrain.bumps).toBe(1);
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
      // At full throttle downhill it runs past its top speed, but the brakes cap it.
      const fast = drive(spec, 90, { grade: -0.12 }).speeds;
      expect(Math.max(...fast)).toBeGreaterThan(spec.topSpeed);
      expect(Math.max(...fast)).toBeLessThan(spec.topSpeed * 1.22);
    }
  });

  it('settles slower on gravel and slower still on grass, each vehicle at its own pace', () => {
    const settled = (spec: VehicleSpec, ground: SurfaceGrip) =>
      drive(spec, 120, { ground }).speeds.at(-1) ?? 0;
    const grassPaces = ALL.map((spec) => {
      const asphalt = settled(spec, SURFACE_GRIP.asphalt);
      const gravel = settled(spec, SURFACE_GRIP.gravel);
      const grass = settled(spec, SURFACE_GRIP.grass);
      expect(gravel).toBeLessThan(asphalt * 0.9);
      expect(gravel).toBeGreaterThan(asphalt * 0.7);
      expect(grass).toBeLessThan(gravel * 0.85);
      expect(grass).toBeGreaterThan(asphalt * 0.5);
      return grass;
    });
    // The pickup's large wheels ride a field better than the small car's and keep more of its
    // top speed; the heavy trucks, short of power for their weight, are the slowest there.
    const [car = 0, pickup = 0, truck = 0, crane = 0] = grassPaces;
    expect(pickup).toBeGreaterThan(car);
    expect(pickup / PICKUP.topSpeed).toBeGreaterThan(car / CAR.topSpeed);
    expect(truck).toBeLessThan(car);
    expect(crane).toBeLessThan(truck);
    expect(new Set(grassPaces.map((pace) => toKmh(pace).toFixed(0))).size).toBe(ALL.length);
  });

  it('lets the hill and the throttle move the pace off the asphalt', () => {
    for (const spec of ALL) {
      for (const ground of [SURFACE_GRIP.gravel, SURFACE_GRIP.grass]) {
        const level = drive(spec, 120, { ground }).speeds.at(-1) ?? 0;
        const up = drive(spec, 120, { ground, grade: 0.06 }).speeds.at(-1) ?? 0;
        const down = drive(spec, 120, { ground, grade: -0.06 }).speeds.at(-1) ?? 0;
        const half = drive(spec, 120, { ground, throttle: 0.5 }).speeds.at(-1) ?? 0;
        // At least 3.6 km/h apart each way.
        expect(up).toBeLessThan(level - 1);
        expect(down).toBeGreaterThan(level + 1);
        expect(half).toBeLessThan(level - 1);
      }
    }
    // Downhill on grass the car runs past the 60 km/h the old governor held it to.
    const down = drive(CAR, 120, { ground: SURFACE_GRIP.grass, grade: -0.08 }).speeds.at(-1);
    expect(toKmh(down ?? 0)).toBeGreaterThan(65);
  });

  it('never pins the speed to one number on rough ground', () => {
    for (const spec of ALL) {
      for (const ground of [SURFACE_GRIP.gravel, SURFACE_GRIP.grass]) {
        // Across a field at full throttle, once settled: the last minute of two.
        const run = drive(spec, 120, { ground, field: { x: 9_000, z: 300 } });
        const kmh = run.samples.slice(-600).map(toKmh);
        const mean = kmh.reduce((sum, value) => sum + value, 0) / kmh.length;
        const spread = Math.sqrt(
          kmh.reduce((sum, value) => sum + (value - mean) ** 2, 0) / kmh.length,
        );
        expect(Math.max(...kmh) - Math.min(...kmh)).toBeGreaterThan(2);
        expect(spread).toBeGreaterThan(0.4);
        // Small moves around the pace, never a jump.
        expect(Math.max(...kmh) - Math.min(...kmh)).toBeLessThan(15);
        // No stretch of a second at one value.
        let longest = 1;
        let current = 1;
        for (let index = 1; index < kmh.length; index += 1) {
          const same = Math.abs((kmh[index] ?? 0) - (kmh[index - 1] ?? 0)) < 0.01;
          current = same ? current + 1 : 1;
          longest = Math.max(longest, current);
        }
        expect(longest).toBeLessThan(10);
      }
    }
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

describe('top speed as a balance of pull and load', () => {
  /** The pace after four minutes at full throttle, km/h. */
  const settled = (spec: VehicleSpec, options: Parameters<typeof drive>[2] = {}) =>
    toKmh(drive(spec, 240, options).speeds.at(-1) ?? 0);

  it('settles each vehicle at its top speed on level asphalt in still air', () => {
    for (const spec of ALL) {
      expect(Math.abs(settled(spec) - toKmh(spec.topSpeed))).toBeLessThan(3);
    }
  });

  it('settles lower uphill, higher downhill, lower at part throttle and into the wind', () => {
    for (const spec of ALL) {
      const level = settled(spec);
      const up = settled(spec, { grade: 0.03 });
      const steeper = settled(spec, { grade: 0.06 });
      const down = settled(spec, { grade: -0.03 });
      // A gentle hill moves the pace by a few km/h, a steeper one by more; never a wall.
      expect(up).toBeLessThan(level - 2);
      expect(up).toBeGreaterThan(level - 12);
      expect(steeper).toBeLessThan(up - 2);
      expect(down).toBeGreaterThan(level + 2);
      expect(down).toBeLessThan(level + 12);
      expect(settled(spec, { throttle: 0.8 })).toBeLessThan(level - 1);
      expect(settled(spec, { throttle: 0.5 })).toBeLessThan(settled(spec, { throttle: 0.8 }) - 2);
      // Three meters a second of wind on the nose or behind moves it by about a km/h.
      expect(settled(spec, { wind: 3 })).toBeLessThan(level - 0.4);
      expect(settled(spec, { wind: -3 })).toBeGreaterThan(level + 0.4);
    }
  });

  it('gives a different pace for every grade: nothing holds one number', () => {
    for (const spec of [CAR, TRUCK]) {
      const paces = [-0.04, -0.02, -0.01, 0, 0.01, 0.02, 0.04].map((grade) =>
        settled(spec, { grade }),
      );
      for (let index = 1; index < paces.length; index += 1) {
        expect((paces[index - 1] ?? 0) - (paces[index] ?? 0)).toBeGreaterThan(0.5);
      }
    }
  });

  it('lets the needle breathe at the top speed on a level road with the breeze', () => {
    for (const spec of ALL) {
      const run = drive(spec, 240, { breeze: true });
      // The last minute, every tenth of a second.
      const kmh = run.samples.slice(-600).map(toKmh);
      const mean = kmh.reduce((sum, value) => sum + value, 0) / kmh.length;
      expect(Math.abs(mean - toKmh(spec.topSpeed))).toBeLessThan(3);
      // Small moves around the pace: more than a few tenths, never a jump.
      expect(Math.max(...kmh) - Math.min(...kmh)).toBeGreaterThan(0.3);
      expect(Math.max(...kmh) - Math.min(...kmh)).toBeLessThan(6);
      // The needle never stands for ten seconds: every window of the minute moves (a vehicle's
      // weight smooths the gusts, so a turn of the pace is slow but never a stop).
      let stillest = Infinity;
      for (let start = 0; start + 100 <= kmh.length; start += 10) {
        const part = kmh.slice(start, start + 100);
        stillest = Math.min(stillest, Math.max(...part) - Math.min(...part));
      }
      expect(stillest).toBeGreaterThan(0.02);
    }
  });

  it('backs up to about its reverse speed and no further on the level', () => {
    for (const spec of ALL) {
      const back = toKmh(drive(spec, 30, { throttle: -1 }).speeds.at(-1) ?? 0);
      expect(Math.abs(back + toKmh(spec.reverseSpeed))).toBeLessThan(1.5);
      // Backing down a slope it runs a little faster: the gear fades, it does not cut.
      const downslope = toKmh(drive(spec, 30, { throttle: -1, grade: 0.05 }).speeds.at(-1) ?? 0);
      expect(downslope).toBeLessThan(back - 0.3);
    }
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
