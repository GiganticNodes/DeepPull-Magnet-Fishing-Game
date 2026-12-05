import { describe, expect, it } from 'vitest';

import {
  EMITTER_STRIDE,
  RING_SECONDS,
  RIPPLE_REACH,
  RipplePool,
  entryStrength,
  holdEmitters,
  pointsAlongOutline,
  rainCoverage,
  setRippleEmitters,
} from './water-ripples.ts';

function packed(pool: RipplePool, slots: number, time = 0, x = 0, z = 0): number[][] {
  const out = new Float32Array(24 * 4);
  const count = pool.pack(x, z, time, out, slots);
  const rings: number[][] = [];
  for (let index = 0; index < count; index += 1) {
    rings.push(Array.from(out.subarray(index * 4, index * 4 + 4)));
  }
  return rings;
}

describe('the ripple pool', () => {
  it('packs a spreading ring with its age and a positive strength', () => {
    const pool = new RipplePool();
    pool.spawn(3, 4, 10, 0.9);
    const [ring] = packed(pool, 8, 11);
    expect(ring?.[0]).toBeCloseTo(3);
    expect(ring?.[1]).toBeCloseTo(4);
    expect(ring?.[2]).toBeCloseTo(1);
    expect(ring?.[3]).toBeCloseTo(0.9);
  });

  it('packs a ring that stays with its seed and a negative strength, for this frame only', () => {
    const pool = new RipplePool();
    pool.hold(1, 1, 0.3, 2.5);
    expect(packed(pool, 8)[0]).toEqual([1, 1, 2.5, expect.closeTo(-0.3, 6)]);
    pool.beginFrame();
    expect(packed(pool, 8)).toEqual([]);
  });

  it('lets a spreading ring die after its life', () => {
    const pool = new RipplePool();
    pool.spawn(0, 0, 0, 1);
    expect(packed(pool, 8, RING_SECONDS - 0.01)).toHaveLength(1);
    expect(packed(pool, 8, RING_SECONDS + 0.01)).toHaveLength(0);
    expect(pool.liveBursts(RING_SECONDS + 0.01)).toBe(0);
  });

  it('keeps the nearest rings within the slots and zeroes the rest', () => {
    const pool = new RipplePool();
    for (let index = 0; index < 10; index += 1) pool.hold(index * 2, 0, 0.3, index);
    const out = new Float32Array(24 * 4).fill(9);
    expect(pool.pack(0, 0, 0, out, 4)).toBe(4);
    expect([out[0], out[4], out[8], out[12]]).toEqual([0, 2, 4, 6]);
    expect(out.subarray(16).every((value) => value === 0)).toBe(true);
  });

  it('leaves out rings beyond its reach of the camera', () => {
    const pool = new RipplePool();
    pool.hold(RIPPLE_REACH + 1, 0, 0.3, 0);
    pool.spawn(0, RIPPLE_REACH + 1, 0, 1);
    expect(packed(pool, 8)).toEqual([]);
  });
});

describe('what stirs the water', () => {
  it('drops rain rings on more of the water the harder it rains', () => {
    expect(rainCoverage(0)).toBe(0);
    expect(rainCoverage(0.1)).toBeGreaterThan(0.25);
    expect(rainCoverage(1)).toBe(1);
    expect(rainCoverage(0.5)).toBeLessThan(rainCoverage(0.9));
  });

  it('makes a bigger ring for a harder entry', () => {
    expect(entryStrength(1)).toBeGreaterThan(entryStrength(0));
    expect(entryStrength(5)).toBe(entryStrength(1));
  });

  it('spaces the posts of a jetty along its sides', () => {
    const points = pointsAlongOutline(
      [
        [0, 0],
        [4, 0],
        [4, 2],
        [0, 2],
      ],
      2,
    );
    // Two parts on each long side, one on each short side.
    expect(points).toHaveLength(6);
    expect(points[0]).toEqual([0, 0]);
    expect(points).toContainEqual([2, 0]);
  });

  it('holds the standing emitters of every source near the camera', () => {
    const release = setRippleEmitters('test', new Float32Array([1, 2, 0.3, 0, 500, 500, 0.3, 1]));
    const pool = new RipplePool();
    holdEmitters(pool, 0, 0, 50);
    expect(packed(pool, 8)).toEqual([[1, 2, 0, expect.closeTo(-0.3, 6)]]);
    release();
    pool.beginFrame();
    holdEmitters(pool, 0, 0, 50);
    expect(packed(pool, 8)).toEqual([]);
    expect(EMITTER_STRIDE).toBe(4);
  });
});
