import { describe, expect, it } from 'vitest';

import {
  FEWEST_FEATHERS,
  MOST_FEATHERS,
  featherBurst,
  featherCount,
  puffFeathers,
} from './feathers.ts';

describe('the feathers of a hit bird', () => {
  it('come off birds only, more the harder the hit', () => {
    expect(featherCount('dog', 10)).toBe(0);
    expect(featherCount('chicken', 0)).toBe(0);
    expect(featherCount('chicken', 1)).toBeGreaterThanOrEqual(FEWEST_FEATHERS);
    expect(featherCount('chicken', 9)).toBeGreaterThan(featherCount('chicken', 3));
    expect(featherCount('duck', 50)).toBe(MOST_FEATHERS);
  });

  it('puff into the shared pool and settle on the ground', () => {
    const before = featherBurst.alive;
    const count = puffFeathers('chicken', 2, 1, 3, 0, 6, 0.4);
    expect(count).toBeGreaterThan(0);
    expect(featherBurst.alive).toBe(Math.min(72, before + count));
    for (let frame = 0; frame < 600; frame += 1) featherBurst.step(1 / 60);
    expect(featherBurst.alive).toBe(0);
    expect(puffFeathers('cat', 0, 0, 0, 0, 6, 0.3)).toBe(0);
  });
});
