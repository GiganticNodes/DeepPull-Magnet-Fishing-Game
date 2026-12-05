import { describe, expect, it } from 'vitest';

import { BAND_INWARD, BAND_OUTWARD, shoreBand } from './shore-band.ts';

// A 4 by 4 square of two triangles, and the same square split into four (a shared center).
const SQUARE = new Float32Array([0, 0, 0, 0, 0, 4, 4, 0, 4, 4, 0, 0]);
const SQUARE_INDICES = new Uint32Array([0, 1, 2, 0, 2, 3]);
const FAN = new Float32Array([0, 0, 0, 0, 0, 4, 4, 0, 4, 4, 0, 0, 2, 0, 2]);
const FAN_INDICES = new Uint32Array([0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]);

function upward(band: ReturnType<typeof shoreBand>): boolean {
  for (let at = 0; at < band.indices.length; at += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => (band.indices[at + k] ?? 0) * 3);
    const p = (i: number | undefined, k: number) => band.positions[(i ?? 0) + k] ?? 0;
    const e1x = p(b, 0) - p(a, 0);
    const e1z = p(b, 2) - p(a, 2);
    const e2x = p(c, 0) - p(a, 0);
    const e2z = p(c, 2) - p(a, 2);
    // y of e1 x e2.
    if (e1z * e2x - e1x * e2z <= 0) return false;
  }
  return true;
}

describe('the wet band of a shore', () => {
  it('runs along the four shore edges only, not the inner diagonals', () => {
    expect(shoreBand(SQUARE, SQUARE_INDICES, 0.3).indices).toHaveLength(4 * 6);
    expect(shoreBand(FAN, FAN_INDICES, 0.3).indices).toHaveLength(4 * 6);
  });

  it('welds the corners of unindexed triangles', () => {
    const unindexed = new Float32Array(
      Array.from(SQUARE_INDICES).flatMap((index) => [
        SQUARE[index * 3] ?? 0,
        SQUARE[index * 3 + 1] ?? 0,
        SQUARE[index * 3 + 2] ?? 0,
      ]),
    );
    expect(shoreBand(unindexed, null, 0.3).indices).toHaveLength(4 * 6);
  });

  it('floats at its lift, faces up, and reaches out past the shore', () => {
    const band = shoreBand(SQUARE, SQUARE_INDICES, 0.3);
    expect(upward(band)).toBe(true);
    let lowX = Infinity;
    let highX = -Infinity;
    for (let at = 0; at < band.positions.length; at += 3) {
      expect(band.positions[at + 1]).toBeCloseTo(0.3, 6);
      expect(band.normals[at + 1]).toBe(1);
      lowX = Math.min(lowX, band.positions[at] ?? 0);
      highX = Math.max(highX, band.positions[at] ?? 0);
    }
    expect(lowX).toBeCloseTo(-BAND_OUTWARD, 6);
    expect(highX).toBeCloseTo(4 + BAND_OUTWARD, 6);
    expect(BAND_INWARD).toBeLessThan(BAND_OUTWARD);
  });

  it('faces up whichever way the triangles wind', () => {
    const flipped = new Uint32Array([0, 2, 1, 0, 3, 2]);
    expect(upward(shoreBand(SQUARE, flipped, 0.3))).toBe(true);
  });

  it('has nothing for no triangles', () => {
    expect(shoreBand(new Float32Array(), new Uint32Array(), 0.3).indices).toHaveLength(0);
  });
});
