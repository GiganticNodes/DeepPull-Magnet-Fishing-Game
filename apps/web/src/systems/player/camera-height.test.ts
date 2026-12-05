import { describe, expect, it } from 'vitest';

import { CameraHeight, MAX_LAG_METERS } from './camera-height.ts';

/** The standard deviation of `values`, in meters. */
function spread(values: readonly number[]): number {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
}

/**
 * The feet height measured on the Village Pond jetty before the fix (bug 53): the coarse deck
 * collider tilted every plank, so the body rose 3 cm along a plank and fell back at its end,
 * once per 0.37 m of deck (4 times a second walking, 10 running).
 */
function plankFeet(seconds: number, speed: number): number {
  const along = (seconds * speed) / 0.37;
  return 0.094 + 0.03 * (along - Math.floor(along));
}

/** Frames of uneven length, as a browser draws them (6 to 20 ms). */
function frames(count: number): number[] {
  return Array.from({ length: count }, (_, index) => 0.006 + 0.014 * ((index * 0.618) % 1));
}

describe('the camera height over the feet', () => {
  it('starts at the feet and holds still over still feet', () => {
    const height = new CameraHeight();
    expect(height.follow(1.2, 0.016)).toBe(1.2);
    for (let frame = 0; frame < 60; frame += 1) expect(height.follow(1.2, 0.016)).toBe(1.2);
  });

  it('keeps the plank bob of a walk and a run out of the view', () => {
    for (const speed of [1.5, 3.8]) {
      const height = new CameraHeight();
      let time = 0;
      const shown: number[] = [];
      const raw: number[] = [];
      let largestStep = 0;
      let last: number | undefined;
      for (const delta of frames(900)) {
        time += delta;
        const feet = plankFeet(time, speed);
        const y = height.follow(feet, delta);
        if (time > 1) {
          shown.push(y);
          raw.push(feet);
          if (last !== undefined) largestStep = Math.max(largestStep, Math.abs(y - last));
        }
        last = y;
      }
      // Before: the view followed the raw bob, about 0.9 cm of spread and 3 cm drops.
      expect(spread(raw)).toBeGreaterThan(0.008);
      expect(spread(shown)).toBeLessThan(0.0015);
      expect(largestStep).toBeLessThan(0.002);
    }
  });

  it('follows a real step up without overshoot and settles within half a second', () => {
    const height = new CameraHeight();
    height.follow(0, 0.016);
    let time = 0;
    let highest = 0;
    let settledAt = Infinity;
    while (time < 1.5) {
      time += 1 / 120;
      const y = height.follow(0.35, 1 / 120);
      highest = Math.max(highest, y);
      if (Math.abs(y - 0.35) < 0.02 && settledAt === Infinity) settledAt = time;
    }
    expect(highest).toBeLessThanOrEqual(0.35 + 1e-9);
    expect(settledAt).toBeLessThan(0.5);
    expect(height.value).toBeCloseTo(0.35, 3);
  });

  it('climbs a staircase as a ramp and never trails a long stair or a fall too far', () => {
    const height = new CameraHeight();
    height.follow(0, 0.016);
    // Stairs of 0.17 m every 0.3 m, run up at 3.8 m/s: a step every 79 ms.
    let time = 0;
    let largestLag = 0;
    const rises: number[] = [];
    let last = 0;
    while (time < 3) {
      time += 1 / 60;
      const feet = 0.17 * Math.floor((time * 3.8) / 0.3);
      const y = height.follow(feet, 1 / 60);
      largestLag = Math.max(largestLag, feet - y);
      rises.push(y - last);
      last = y;
    }
    expect(largestLag).toBeLessThanOrEqual(MAX_LAG_METERS + 1e-9);
    // Never down while the stair goes up.
    expect(Math.min(...rises)).toBeGreaterThanOrEqual(-1e-9);
    // A drop off a deck into the water: held at most the lag above the falling feet.
    const fall = new CameraHeight();
    fall.follow(0.1, 0.016);
    let feet = 0.1;
    for (let frame = 0; frame < 30; frame += 1) {
      feet -= 0.08;
      expect(fall.follow(feet, 1 / 60) - feet).toBeLessThanOrEqual(MAX_LAG_METERS + 1e-9);
    }
  });

  it('is steady over a long frame and starts again at the feet after a reset', () => {
    const height = new CameraHeight();
    height.follow(0, 0.016);
    const y = height.follow(0.2, 0.5);
    expect(y).toBeGreaterThan(0.15);
    expect(y).toBeLessThanOrEqual(0.2);
    height.reset();
    expect(height.follow(5, 0.016)).toBe(5);
    expect(height.snap(-1)).toBe(-1);
    expect(height.follow(-1, 0)).toBe(-1);
  });
});
