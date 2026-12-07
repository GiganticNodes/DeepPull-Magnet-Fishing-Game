import { describe, expect, it } from 'vitest';

import { GRAVITY, VEHICLE_SPECS } from './vehicle-specs.ts';
import {
  DRY_DRIVE,
  FLOAT_SHARE,
  FLOOD_SECONDS,
  MEDIUM_TOP_KMH,
  NO_RESISTANCE,
  RESTART_SECONDS,
  SHALLOW_TOP_KMH,
  SINK_SHARE,
  STALL_RATE,
  buoyancy,
  createWaterEngine,
  hubDepth,
  inWater,
  mediumShare,
  shallowDepth,
  stallDepth,
  stepWaterEngine,
  vehicleDepth,
  waterBand,
  waterDrive,
  waterResistance,
  waterSlowing,
  waterTopSpeed,
} from './water-drag.ts';

const CAR = VEHICLE_SPECS[1];
const SPECS = Object.values(VEHICLE_SPECS);
const STEP = 1 / 60;
const KMH = 1 / 3.6;
/** The creek under the truss bridge (Bridge Creek): its water over its bed in the middle. */
const CREEK_DEPTH = 0.56;

/** The speed the resistance holds at full launch pull, m/s (where it equals `acceleration`). */
function settledSpeed(spec: (typeof SPECS)[number], depth: number): number {
  const { linear, quadratic } = waterResistance(spec, depth);
  // linear * v + quadratic * v^2 = acceleration.
  return (
    (-linear + Math.sqrt(linear * linear + 4 * quadratic * spec.acceleration)) / (2 * quadratic)
  );
}

describe('the depth bands of a vehicle', () => {
  it('are dry, shallow to a little over the hubs, medium to the doors, and deep past them', () => {
    for (const spec of SPECS) {
      expect(shallowDepth(spec)).toBeGreaterThan(hubDepth(spec));
      expect(stallDepth(spec)).toBeGreaterThan(shallowDepth(spec));
      expect(waterBand(spec, undefined)).toBe('dry');
      expect(waterBand(spec, 0)).toBe('dry');
      expect(waterBand(spec, -0.3)).toBe('dry');
      expect(waterBand(spec, hubDepth(spec))).toBe('shallow');
      expect(waterBand(spec, shallowDepth(spec) + 0.01)).toBe('medium');
      expect(waterBand(spec, stallDepth(spec) - 0.01)).toBe('medium');
      expect(waterBand(spec, stallDepth(spec))).toBe('deep');
    }
  });

  it('put the starter car shallow to about 0.4 m and the creek under the bridge in medium', () => {
    expect(shallowDepth(CAR)).toBeGreaterThanOrEqual(0.35);
    expect(shallowDepth(CAR)).toBeLessThanOrEqual(0.45);
    expect(waterBand(CAR, CREEK_DEPTH)).toBe('medium');
  });

  it('scale with the vehicle: the bigger ones wade deeper', () => {
    const car = VEHICLE_SPECS[1];
    const pickup = VEHICLE_SPECS[2];
    const truck = VEHICLE_SPECS[3];
    const crane = VEHICLE_SPECS[4];
    expect(shallowDepth(pickup)).toBeGreaterThan(shallowDepth(car));
    expect(shallowDepth(truck)).toBeGreaterThan(shallowDepth(pickup));
    expect(shallowDepth(crane)).toBeGreaterThan(shallowDepth(truck));
    expect(stallDepth(pickup)).toBeGreaterThan(stallDepth(car));
    expect(stallDepth(truck)).toBeGreaterThan(stallDepth(pickup));
    expect(stallDepth(crane)).toBeGreaterThanOrEqual(stallDepth(truck));
    // The heavy truck fords the creek in its shallow band.
    expect(waterBand(truck, CREEK_DEPTH)).toBe('shallow');
  });

  it('keep a drowned engine in the deep band just below the doors', () => {
    const below = stallDepth(CAR) - 0.03;
    expect(waterBand(CAR, below)).toBe('medium');
    expect(waterBand(CAR, below, true)).toBe('deep');
    expect(waterBand(CAR, below - 0.05, true)).toBe('medium');
  });
});

describe('the water slowing a vehicle', () => {
  it('leaves dry ground alone', () => {
    expect(waterResistance(CAR, 0)).toBe(NO_RESISTANCE);
    expect(waterSlowing(NO_RESISTANCE, { x: 10, y: 0, z: 0 }, STEP)).toEqual({ x: 0, z: 0 });
  });

  it('lowers the top speed with the depth: about 28 km/h at the top of shallow, a crawl in medium', () => {
    for (const spec of SPECS) {
      expect(settledSpeed(spec, shallowDepth(spec))).toBeCloseTo(SHALLOW_TOP_KMH * KMH, 6);
      const crawl = settledSpeed(spec, stallDepth(spec) - 1e-9);
      expect(crawl).toBeCloseTo(MEDIUM_TOP_KMH * KMH, 4);
      // In the creek under the bridge the starter car crawls at about 10 km/h at most.
      expect(settledSpeed(CAR, CREEK_DEPTH)).toBeLessThan(13 * KMH);
      expect(settledSpeed(CAR, CREEK_DEPTH)).toBeGreaterThan(7 * KMH);
      // Deeper is always slower.
      let last = Infinity;
      for (let depth = 0.05; depth < stallDepth(spec); depth += 0.05) {
        const top = waterTopSpeed(spec, depth);
        expect(top).toBeLessThanOrEqual(last);
        last = top;
      }
    }
  });

  it('grips a wet bed a little less, never under 85 %', () => {
    const shallow = waterResistance(CAR, 0.2);
    const medium = waterResistance(CAR, CREEK_DEPTH);
    expect(shallow.grip).toBeLessThan(1);
    expect(medium.grip).toBeLessThan(shallow.grip);
    expect(medium.grip).toBeGreaterThanOrEqual(0.85);
  });

  it('opposes the motion and never reverses it', () => {
    const resistance = waterResistance(CAR, CREEK_DEPTH);
    const slow = waterSlowing(resistance, { x: 3, y: 0, z: -4 }, STEP);
    expect(slow.x).toBeLessThan(0);
    expect(slow.z).toBeGreaterThan(0);
    const crawl = waterSlowing(resistance, { x: 0.001, y: 0, z: 0 }, 1);
    expect(Math.abs(crawl.x)).toBeLessThanOrEqual(0.001);
  });
});

describe('the engine in the water', () => {
  it('keeps running in shallow water, whatever the throttle', () => {
    const engine = createWaterEngine();
    for (let step = 0; step < 600; step += 1) {
      stepWaterEngine(engine, CAR, 0.3, 1, 20 * KMH, STEP, () => 0);
    }
    expect(engine.stalled).toBe(false);
    expect(waterDrive(CAR, 0.3, engine.stalled)).toBe(DRY_DRIVE);
  });

  it('never stalls in medium water at a gentle throttle or a slow crawl', () => {
    const engine = createWaterEngine();
    for (let step = 0; step < 600; step += 1) {
      stepWaterEngine(engine, CAR, CREEK_DEPTH, 0.5, 20 * KMH, STEP, () => 0);
      stepWaterEngine(engine, CAR, CREEK_DEPTH, 1, 1 * KMH, STEP, () => 0);
    }
    expect(engine.stalled).toBe(false);
  });

  it('may stall when pushed hard in medium water, by a chance that grows with the depth', () => {
    const pushed = waterTopSpeed(CAR, CREEK_DEPTH);
    const engine = createWaterEngine();
    stepWaterEngine(engine, CAR, CREEK_DEPTH, 1, pushed, STEP, () => 0);
    expect(engine).toMatchObject({ stalled: true, stalls: 1 });
    const lucky = createWaterEngine();
    stepWaterEngine(lucky, CAR, CREEK_DEPTH, 1, pushed, STEP, () => 1);
    expect(lucky.stalled).toBe(false);
    // The chance per second at the top of the band, and less lower in it.
    const share = mediumShare(CAR, CREEK_DEPTH);
    expect(share).toBeGreaterThan(0);
    expect(share).toBeLessThan(1);
    const perSecond = STALL_RATE * share * share;
    expect(perSecond).toBeLessThan(STALL_RATE);
    expect(perSecond).toBeGreaterThan(0.02);
  });

  it('restarts a stalled engine once the throttle is let go long enough', () => {
    const engine = createWaterEngine();
    engine.stalled = true;
    const steps = Math.ceil(RESTART_SECONDS / STEP);
    // Held on, it never restarts.
    for (let step = 0; step < steps * 2; step += 1) {
      stepWaterEngine(engine, CAR, CREEK_DEPTH, 1, 0, STEP, () => 1);
    }
    expect(engine.stalled).toBe(true);
    expect(waterDrive(CAR, CREEK_DEPTH, engine.stalled)).toMatchObject({ engineShare: 0 });
    for (let step = 0; step < steps + 1; step += 1) {
      stepWaterEngine(engine, CAR, CREEK_DEPTH, 0, 0, STEP, () => 1);
    }
    expect(engine).toMatchObject({ stalled: false, restarts: 1 });
  });

  it('drowns in deep water, stays off there, and restarts only out of it', () => {
    const engine = createWaterEngine();
    const deep = stallDepth(CAR) + 0.2;
    for (let step = 0; step < 300; step += 1) {
      stepWaterEngine(engine, CAR, deep, 0, 0, STEP, () => 1);
    }
    expect(engine).toMatchObject({ stalled: true, drowned: true, stalls: 1 });
    expect(engine.flooded).toBeCloseTo(300 * STEP, 6);
    stepWaterEngine(engine, CAR, CREEK_DEPTH - 0.1, 0, 0, STEP, () => 1);
    expect(engine).toMatchObject({ stalled: true, drowned: false, flooded: 0 });
    for (let step = 0; step < Math.ceil(RESTART_SECONDS / STEP) + 1; step += 1) {
      stepWaterEngine(engine, CAR, CREEK_DEPTH - 0.1, 0, 0, STEP, () => 1);
    }
    expect(engine.stalled).toBe(false);
  });
});

describe('a body in deep water', () => {
  it('feels no lift below the doors', () => {
    for (const spec of SPECS) expect(buoyancy(spec, stallDepth(spec) - 0.01, 0)).toBe(0);
  });

  it('floats at first and sinks gently once the cabin floods', () => {
    for (const spec of SPECS) {
      const under = spec.height;
      expect(buoyancy(spec, under, 0)).toBeCloseTo(GRAVITY * FLOAT_SHARE, 6);
      expect(buoyancy(spec, under, FLOOD_SECONDS)).toBeCloseTo(GRAVITY * SINK_SHARE, 6);
      expect(buoyancy(spec, under, FLOOD_SECONDS)).toBeLessThan(GRAVITY);
    }
  });
});

describe('the drive and the depth', () => {
  it('cuts the engine of a stalled vehicle and keeps the plants hold on the brakes', () => {
    const command = { engineForce: 1000, brake: 2, steering: 0.2 };
    expect(inWater(command, CAR, DRY_DRIVE, STEP)).toBe(command);
    const stalled = inWater(command, CAR, waterDrive(CAR, 2, false), STEP);
    expect(stalled.engineForce).toBe(0);
    expect(stalled.steering).toBe(0.2);
    const held = inWater(command, CAR, { engineShare: 0.9, drag: 1, stalled: false }, STEP);
    expect(held.brake).toBeGreaterThan(2);
  });

  it('reads the deeper of the body and the mean of the wheels', () => {
    expect(vehicleDepth(undefined, [])).toBe(0);
    expect(vehicleDepth(0.2, [0.1, 0.1, 0.1, 0.1])).toBe(0.2);
    // The front wheels in a stream, the body still on the bank.
    expect(vehicleDepth(0, [0.4, 0.4, 0, 0])).toBeCloseTo(0.2, 9);
    expect(vehicleDepth(-1, [Number.NaN, -0.2])).toBe(0);
  });
});
