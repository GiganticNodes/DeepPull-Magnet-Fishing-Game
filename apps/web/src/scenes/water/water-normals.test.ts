import { describe, expect, it } from 'vitest';

import { WAVE_COUNT, waveSet, waveTexels } from './water-normals.ts';

const SIZE = 64;
const texels = waveTexels(SIZE);

function normalAt(column: number, row: number): [number, number, number] {
  const at = (((row + SIZE) % SIZE) * SIZE + ((column + SIZE) % SIZE)) * 4;
  return [
    (texels[at] ?? 0) / 127.5 - 1,
    (texels[at + 1] ?? 0) / 127.5 - 1,
    (texels[at + 2] ?? 0) / 127.5 - 1,
  ];
}

function gap(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(
    (a[0] ?? 0) - (b[0] ?? 0),
    (a[1] ?? 0) - (b[1] ?? 0),
    (a[2] ?? 0) - (b[2] ?? 0),
  );
}

describe('the wave texture', () => {
  it('sums waves of whole cycles per tile, all different', () => {
    const waves = waveSet(35);
    expect(waves).toHaveLength(WAVE_COUNT);
    expect(new Set(waves.map((wave) => `${wave.cu}:${wave.cv}`)).size).toBe(WAVE_COUNT);
    for (const wave of waves) {
      expect(Number.isInteger(wave.cu) && Number.isInteger(wave.cv)).toBe(true);
    }
  });

  it('is the same every run', () => {
    expect(waveTexels(SIZE)).toEqual(texels);
  });

  it('tiles: across its edges it changes no more than between neighbor texels inside', () => {
    let inside = 0;
    let across = 0;
    for (let row = 0; row < SIZE; row += 1) {
      inside = Math.max(inside, gap(normalAt(SIZE / 2, row), normalAt(SIZE / 2 + 1, row)));
      across = Math.max(across, gap(normalAt(SIZE - 1, row), normalAt(0, row)));
    }
    for (let column = 0; column < SIZE; column += 1) {
      inside = Math.max(inside, gap(normalAt(column, SIZE / 2), normalAt(column, SIZE / 2 + 1)));
      across = Math.max(across, gap(normalAt(column, SIZE - 1), normalAt(column, 0)));
    }
    expect(across).toBeLessThanOrEqual(inside * 1.5 + 0.02);
  });

  it('holds unit normals that point up', () => {
    for (let at = 0; at < SIZE * SIZE; at += 37) {
      const n = normalAt(at % SIZE, Math.floor(at / SIZE));
      expect(Math.hypot(...n)).toBeCloseTo(1, 1);
      expect(n[2]).toBeGreaterThan(0.5);
    }
  });

  it('spans the whole height range for the foam pattern', () => {
    let low = 255;
    let high = 0;
    for (let at = 3; at < texels.length; at += 4) {
      low = Math.min(low, texels[at] ?? 0);
      high = Math.max(high, texels[at] ?? 0);
    }
    expect(low).toBe(0);
    expect(high).toBe(255);
  });
});
