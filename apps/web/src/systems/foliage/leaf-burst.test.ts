import { describe, expect, it } from 'vitest';

import {
  LeafBurst,
  MAX_BURST,
  MAX_LEAVES,
  RUSTLE_WALKER_METERS,
  burstSize,
  createRustle,
  rustleStep,
  type BurstSource,
} from './leaf-burst.ts';

const SOURCE: BurstSource = {
  kind: 'bush',
  x: 0,
  z: 0,
  base: 1,
  height: 1.2,
  vx: 3,
  vz: 0,
};

describe('a burst of leaves', () => {
  it('grows with the speed of the one passing, up to a cap', () => {
    expect(burstSize('bush', 0)).toBe(0);
    expect(burstSize('bush', 1)).toBeGreaterThanOrEqual(1);
    expect(burstSize('bush', 4)).toBeGreaterThan(burstSize('bush', 2));
    expect(burstSize('bush', 40)).toBe(MAX_BURST);
    expect(burstSize('grass', 4)).toBeLessThan(burstSize('bush', 4));
  });

  it('flies up out of the plant, falls to the ground, and is gone', () => {
    const burst = new LeafBurst(7);
    burst.emit(SOURCE, 6);
    expect(burst.alive).toBe(6);
    const leaf = burst.leaves.find((candidate) => candidate.alive);
    expect(leaf).toBeDefined();
    if (leaf === undefined) return;
    const start = leaf.y;
    burst.step(0.1);
    expect(leaf.y).toBeGreaterThan(start);
    for (let frame = 0; frame < 60; frame += 1) burst.step(1 / 30);
    // Down on the plant's ground, lying still.
    expect(leaf.y).toBeCloseTo(SOURCE.base, 1);
    for (let frame = 0; frame < 120; frame += 1) burst.step(1 / 30);
    expect(burst.alive).toBe(0);
    expect(burst.scaleOf(leaf)).toBe(0);
  });

  it('takes the oldest leaves when the pool is full', () => {
    const burst = new LeafBurst(3);
    for (let index = 0; index < 10; index += 1) {
      burst.emit(SOURCE, MAX_BURST);
      burst.step(1 / 60);
    }
    expect(burst.alive).toBe(MAX_LEAVES);
  });
});

describe('the rustle of a runner', () => {
  it('sheds leaves soon after it enters plants and then every stretch of the way', () => {
    const rustle = createRustle();
    expect(rustleStep(rustle, 0, 0, false, 3.5, 2.2, RUSTLE_WALKER_METERS)).toBe(false);
    let bursts = 0;
    let firstAt = -1;
    for (let step = 1; step <= 60; step += 1) {
      const z = step * 0.06;
      if (rustleStep(rustle, 0, z, true, 3.5, 2.2, RUSTLE_WALKER_METERS)) {
        bursts += 1;
        if (firstAt < 0) firstAt = z;
      }
    }
    expect(firstAt).toBeGreaterThan(0);
    expect(firstAt).toBeLessThan(RUSTLE_WALKER_METERS * 0.5);
    // 3.6 m through plants.
    expect(bursts).toBeGreaterThanOrEqual(3);
    expect(bursts).toBeLessThanOrEqual(5);
  });

  it('sheds nothing at a walk', () => {
    const rustle = createRustle();
    for (let step = 1; step <= 60; step += 1) {
      expect(rustleStep(rustle, 0, step * 0.03, true, 1.4, 2.2, RUSTLE_WALKER_METERS)).toBe(false);
    }
  });
});
