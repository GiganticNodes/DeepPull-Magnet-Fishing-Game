import { describe, expect, it } from 'vitest';

import { createRandom } from '../src/random.ts';

const draws = (seed: number, count: number): number[] => {
  const random = createRandom(seed);
  return Array.from({ length: count }, () => random.next());
};

describe('createRandom', () => {
  it('repeats the same sequence for the same seed', () => {
    expect(draws(42, 50)).toEqual(draws(42, 50));
  });

  it('gives a different sequence for another seed', () => {
    expect(draws(42, 50)).not.toEqual(draws(43, 50));
  });

  it('stays at or above 0 and below 1', () => {
    const values = draws(7, 20_000);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
  });

  it('is close to uniform', () => {
    const values = draws(11, 100_000);
    const mean = values.reduce((total, value) => total + value, 0) / values.length;
    expect(Math.abs(mean - 0.5)).toBeLessThan(0.005);
  });

  it('draws every whole number below the bound', () => {
    const random = createRandom(3);
    const seen = new Set(Array.from({ length: 600 }, () => random.int(6)));
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('rejects a bound that is not a positive whole number', () => {
    const random = createRandom(3);
    expect(() => random.int(0)).toThrow(RangeError);
    expect(() => random.int(1.5)).toThrow(RangeError);
  });

  it('picks an element of the list', () => {
    const random = createRandom(5);
    const list = ['a', 'b', 'c'];
    for (let draw = 0; draw < 30; draw += 1) {
      expect(list).toContain(random.pick(list));
    }
  });

  it('rejects an empty list', () => {
    expect(() => createRandom(5).pick([])).toThrow(RangeError);
  });
});
