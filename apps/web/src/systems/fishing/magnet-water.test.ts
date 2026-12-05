import { describe, expect, it } from 'vitest';

import {
  magnetBeat,
  magnetStir,
  magnetWater,
  stirBeat,
  stirRing,
  stirSplash,
} from './magnet-water.ts';

describe('the magnet and the water', () => {
  it('splashes as the magnet lands and rings as it comes out', () => {
    expect(magnetStir('sink', 'flight')).toBe('splash');
    expect(magnetStir('sink', 'sink')).toBeUndefined();
    expect(magnetStir('surface', 'pull')).toBe('ring');
    expect(magnetStir('blast', 'pull')).toBe('ring');
    expect(magnetStir('giveUp', 'stuck')).toBe('ring');
    expect(magnetStir('slack', 'sink')).toBe('ring');
    expect(magnetStir('surface', undefined)).toBeUndefined();
    expect(magnetStir('show', 'surface')).toBeUndefined();
    expect(magnetStir('ready', 'rest')).toBeUndefined();
  });

  it('rings quickly while sinking and slowly while dragged, never above the water', () => {
    expect(magnetBeat('sink')).toBeLessThan(magnetBeat('pull') ?? 0);
    expect(magnetBeat('stuck')).toBeLessThan(magnetBeat('pull') ?? 0);
    expect(magnetBeat('tighten')).toBeGreaterThan(0);
    for (const stage of ['ready', 'throw', 'flight', 'surface', 'show', 'rest'] as const) {
      expect(magnetBeat(stage)).toBeUndefined();
    }
  });

  it('counts every stir for the water to ring once', () => {
    const before = { ...magnetWater };
    stirSplash(1, 2);
    stirRing(3, 4);
    stirBeat(5, 6, 0.3);
    expect(magnetWater.splashes).toBe(before.splashes + 1);
    expect(magnetWater.rings).toBe(before.rings + 1);
    expect(magnetWater.beats).toBe(before.beats + 1);
    expect([magnetWater.x, magnetWater.z, magnetWater.beatStrength]).toEqual([5, 6, 0.3]);
  });
});
