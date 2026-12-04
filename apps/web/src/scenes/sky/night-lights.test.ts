import { describe, expect, it } from 'vitest';

import { lampPosts } from '../../systems/terrain/furniture.ts';
import { ornateLamps } from './lantern-glow.ts';
import { lampHeads, nearestLamps, steppedGlow } from './night-lights.ts';

describe('the lamp heads', () => {
  it('lists every lamp of Town and the roads, up in the air', () => {
    const heads = lampHeads();
    expect(heads.length % 3).toBe(0);
    expect(heads.length / 3).toBe(lampPosts().length + ornateLamps().length);
    expect(heads.length / 3).toBeGreaterThan(20);
    // The ornate lamps' lanterns hang lower than the road lamps' glass.
    for (let index = 1; index < heads.length; index += 3) {
      expect(heads[index]).toBeGreaterThan(2.5);
    }
  });
});

describe('the nearest lamps', () => {
  const points = new Float32Array([0, 4, 0, 10, 4, 0, 3, 4, 0, 50, 4, 0, -2, 4, 0]);

  it('picks the nearest within reach, nearest first', () => {
    const out = new Int32Array(3);
    const distances = new Float32Array(3);
    expect(nearestLamps(points, 0, 0, 20, out, distances)).toBe(3);
    expect([...out]).toEqual([0, 4, 2]);
  });

  it('finds fewer when fewer are within reach', () => {
    const out = new Int32Array(4).fill(-1);
    const distances = new Float32Array(4);
    expect(nearestLamps(points, 50, 0, 5, out, distances)).toBe(1);
    expect(out[0]).toBe(3);
  });
});

describe('the glow steps', () => {
  it('rounds to 1/32 and stays within 0 and 1', () => {
    expect(steppedGlow(0.5)).toBe(0.5);
    expect(steppedGlow(0.51)).toBe(16 / 32);
    expect(steppedGlow(-1)).toBe(0);
    expect(steppedGlow(2)).toBe(1);
  });
});
