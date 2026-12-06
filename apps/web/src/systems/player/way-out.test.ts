import { describe, expect, it } from 'vitest';

import type { FramePoint } from '../locations/location-data.ts';
import {
  EXIT_HERE_METERS,
  STUCK_PROGRESS_METERS,
  STUCK_SECONDS,
  StuckWatch,
  nearestExit,
  shoreSamples,
  sideOf,
  wayOutText,
} from './way-out.ts';

const STEP = 1 / 60;

/** A square pond 20 m wide, counter-clockwise or clockwise. */
const SQUARE: readonly FramePoint[] = [
  [-10, -10],
  [10, -10],
  [10, 10],
  [-10, 10],
];

describe('the shore, sampled for ways out', () => {
  it('samples the outline every spacing meters, with the normal out of the water', () => {
    for (const outline of [SQUARE, [...SQUARE].reverse()]) {
      const samples = shoreSamples(outline, 2, 100);
      // 80 m of outline: a point every 2 m (the closing point may repeat the first).
      expect(samples.length).toBeGreaterThanOrEqual(40);
      expect(samples.length).toBeLessThanOrEqual(41);
      for (const sample of samples) {
        // Out of the water points away from the middle, and is a unit vector.
        expect(Math.hypot(sample.outAcross, sample.outToward)).toBeCloseTo(1, 6);
        expect(sample.across * sample.outAcross + sample.toward * sample.outToward).toBeGreaterThan(
          0,
        );
      }
    }
  });

  it('leaves out the shore near the rim, where a river runs out of the location', () => {
    const samples = shoreSamples(SQUARE, 2, 12);
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.length).toBeLessThan(40);
    for (const sample of samples) expect(Math.hypot(sample.across, sample.toward)).toBeLessThan(12);
  });
});

describe('a player stuck at the shore', () => {
  it('is stuck after pushing in place for the stuck time, once, then starts over', () => {
    const watch = new StuckWatch();
    let due = 0;
    let firstAt = -1;
    for (let index = 0; index < Math.ceil((STUCK_SECONDS * 2.5) / STEP); index += 1) {
      if (watch.note(0, 0, true, true, false, STEP)) {
        due += 1;
        if (firstAt < 0) firstAt = index * STEP;
      }
    }
    expect(firstAt).toBeGreaterThanOrEqual(STUCK_SECONDS - 2 * STEP);
    expect(firstAt).toBeLessThanOrEqual(STUCK_SECONDS + 2 * STEP);
    expect(due).toBe(2);
  });

  it('is not stuck while it gets somewhere, stops pushing, can climb, or is out of the water', () => {
    const cases: readonly ((step: number) => Parameters<StuckWatch['note']>)[] = [
      // Swimming along the shore at a slow crawl.
      (step) => [step * STEP * (STUCK_PROGRESS_METERS * 0.5), 0, true, true, false, STEP],
      (step) => [0, 0, step % 120 < 100, true, false, STEP],
      () => [0, 0, true, true, true, STEP],
      () => [0, 0, true, false, false, STEP],
    ];
    for (const at of cases) {
      const watch = new StuckWatch();
      let due = false;
      for (let step = 0; step < (STUCK_SECONDS * 3) / STEP; step += 1) {
        if (watch.note(...at(step))) due = true;
      }
      expect(due).toBe(false);
    }
  });
});

describe('the way out', () => {
  it('is the nearest one, never the spot where the player is stuck', () => {
    const exits = [
      { x: 0.5, z: 0 },
      { x: 6, z: 0 },
      { x: -4, z: 0 },
    ];
    const found = nearestExit(exits, 0, 0);
    expect(found?.at).toEqual({ x: -4, z: 0 });
    expect(found?.distance).toBeCloseTo(4, 6);
    expect(nearestExit([{ x: EXIT_HERE_METERS * 0.5, z: 0 }], 0, 0)).toBeUndefined();
    expect(nearestExit([], 0, 0)).toBeUndefined();
  });

  it('is named on the side of the view it lies on', () => {
    for (const yaw of [0, 1.1, -2.4, Math.PI]) {
      const ahead = { x: Math.sin(yaw), z: Math.cos(yaw) };
      // Right of a heading, as the walk steers (`on-foot.ts`).
      const right = { x: -Math.cos(yaw), z: Math.sin(yaw) };
      expect(sideOf(ahead.x * 5, ahead.z * 5, yaw)).toBe('ahead');
      expect(sideOf(-ahead.x * 5, -ahead.z * 5, yaw)).toBe('behind');
      expect(sideOf(right.x * 5, right.z * 5, yaw)).toBe('right');
      expect(sideOf(-right.x * 5, -right.z * 5, yaw)).toBe('left');
    }
  });

  it('says how far and which way, in whole meters', () => {
    expect(wayOutText('left', 7.4)).toBe(
      'Too steep to get out here. There is a way out 7 m to your left.',
    );
    expect(wayOutText('ahead', 0.2)).toBe(
      'Too steep to get out here. There is a way out 1 m ahead of you.',
    );
    expect(wayOutText('behind', 12.6)).toContain('13 m behind you');
  });
});
