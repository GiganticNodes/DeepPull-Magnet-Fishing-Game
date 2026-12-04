import { describe, expect, it } from 'vitest';

import {
  IMPOSTOR_FLOATS,
  cameraInModel,
  cellBasis,
  ditherNoise,
  impostorDraws,
  impostorFade,
  impostorReveal,
  modelDraws,
  placeInstance,
  quadBasis,
  quadCorner,
  towardCamera,
  viewBasis,
  viewSamples,
  viewUv,
  writeImpostorInstance,
  type Vec3,
  type ViewGrid,
} from './impostor-views.ts';

/** The tree layout of the bake (`tools/asset-pipeline/src/impostor/layout.ts`). */
const GRID: ViewGrid = { azimuths: 12, rows: 3, rowStep: (25 * Math.PI) / 180 };

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function expectVec(actual: Vec3, expected: Vec3, digits = 5) {
  actual.forEach((value, index) => {
    expect(value).toBeCloseTo(expected[index] ?? NaN, digits);
  });
}

describe('impostor views', () => {
  it('follow the bake conventions (the same numbers the pipeline tests pin)', () => {
    // Azimuth 1 of 12 at the 25 degree row.
    const basis = cellBasis(GRID, 1, 1);
    expectVec(basis.toward, [0.45315, 0.42262, 0.78489], 4);
    expectVec(basis.right, [0.86603, 0, -0.5], 4);
    expectVec(basis.up, [-0.21131, 0.90631, -0.366], 4);
    // An orthonormal frame with up = toward x right.
    for (const [theta, phi] of [
      [0, 0],
      [2, 0.4],
      [5.5, 0.87],
    ] as const) {
      const { toward, right, up } = viewBasis(theta, phi);
      expect(dot(toward, right)).toBeCloseTo(0, 9);
      expect(dot(toward, up)).toBeCloseTo(0, 9);
      expect(dot(right, up)).toBeCloseTo(0, 9);
      expectVec(up, [
        toward[1] * right[2] - toward[2] * right[1],
        toward[2] * right[0] - toward[0] * right[2],
        toward[0] * right[1] - toward[1] * right[0],
      ]);
    }
  });

  it('blend the two azimuths and the two rows around the camera, weights adding to one', () => {
    for (const [theta, phi] of [
      [0.1, 0.05],
      [3.3, 0.6],
      [6.2, 0.2],
      [1, -0.3],
      [4, 1.4],
    ] as const) {
      const samples = viewSamples(GRID, viewBasis(theta, phi).toward);
      expect(samples).toHaveLength(4);
      expect(samples.reduce((sum, sample) => sum + sample.weight, 0)).toBeCloseTo(1, 9);
      for (const sample of samples) {
        expect(sample.column).toBeGreaterThanOrEqual(0);
        expect(sample.column).toBeLessThan(GRID.azimuths);
        expect(sample.row).toBeGreaterThanOrEqual(0);
        expect(sample.row).toBeLessThan(GRID.rows);
      }
    }
    // Exactly on a baked view: that view alone.
    const exact = viewSamples(GRID, cellBasis(GRID, 4, 1).toward);
    const heaviest = exact.reduce((a, b) => (b.weight > a.weight ? b : a));
    expect(heaviest).toMatchObject({ column: 4, row: 1 });
    expect(heaviest.weight).toBeCloseTo(1, 6);
    // Halfway between azimuths 2 and 3 on the horizon.
    const half = viewSamples(GRID, viewBasis((2.5 * 2 * Math.PI) / 12, 0).toward);
    expect(half.filter((sample) => sample.weight > 0.01)).toEqual([
      { column: 2, row: 0, weight: expect.closeTo(0.5, 6) as number },
      { column: 3, row: 0, weight: expect.closeTo(0.5, 6) as number },
    ]);
    // Wraps past the last azimuth to the first.
    const wrap = viewSamples(GRID, viewBasis(2 * Math.PI - 0.1, 0).toward);
    expect(wrap.slice(0, 2).map((sample) => sample.column)).toEqual([11, 0]);
    // Below the horizon the horizon row, above the top the top row.
    expect(
      viewSamples(GRID, viewBasis(1, -0.5).toward).every((s) => s.row === 0 || s.weight === 0),
    ).toBe(true);
    const above = viewSamples(GRID, viewBasis(1, 1.5).toward).filter((s) => s.weight > 0);
    expect(above.every((sample) => sample.row === 2)).toBe(true);
  });

  it('sample the center of the sphere in the middle of every view, and the quad edges at its rim', () => {
    const center: Vec3 = [0.1, 4, 0.3];
    const radius = 5;
    const toward = viewBasis(0.7, 0.3).toward;
    for (const { column, row } of viewSamples(GRID, toward)) {
      const uv = viewUv(center, toward, cellBasis(GRID, column, row), center, radius);
      expect(uv.u).toBeCloseTo(0.5, 9);
      expect(uv.v).toBeCloseTo(0.5, 9);
    }
    // Seen exactly from a baked view, the quad's corners are the view's corners.
    const view = cellBasis(GRID, 3, 0);
    const corners = [
      [-1, 1, 0, 0],
      [1, 1, 1, 0],
      [1, -1, 1, 1],
      [-1, -1, 0, 1],
    ] as const;
    for (const [x, y, u, v] of corners) {
      const uv = viewUv(
        quadCorner(view.toward, center, radius, x, y),
        view.toward,
        view,
        center,
        radius,
      );
      expect(uv.u).toBeCloseTo(u, 6);
      expect(uv.v).toBeCloseTo(v, 6);
    }
  });

  it('keep the quad facing the camera with a level right edge, even straight above', () => {
    const toward = viewBasis(2.2, 0.5).toward;
    const { right, up } = quadBasis(toward);
    expect(right[1]).toBe(0);
    expect(dot(right, toward)).toBeCloseTo(0, 9);
    expect(dot(up, toward)).toBeCloseTo(0, 9);
    expect(up[1]).toBeGreaterThan(0);
    expect(quadBasis([0, 1, 0]).right).toEqual([1, 0, 0]);
  });

  it('see the camera from a copy as the inverse of its matrix', () => {
    const matrix = new Float32Array(IMPOSTOR_FLOATS);
    const [x, y, z, heading, scale] = [120, 14, -35, 1.1, 1.3];
    writeImpostorInstance(matrix, 0, x, y, z, heading, scale, 37.5, 12.5, 4.2);
    const local: Vec3 = [3, 7, -2];
    const world = placeInstance(matrix, 0, local);
    expectVec(cameraInModel(world, x, y, z, heading, scale), local, 4);
    expectVec(towardCamera(local, [0, 0, 0]), [
      3 / Math.hypot(3, 7, 2),
      7 / Math.hypot(3, 7, 2),
      -2 / Math.hypot(3, 7, 2),
    ]);
  });
});

describe('impostor placement', () => {
  it('stands the picture where the model stands: the trunk base on the scatter point', () => {
    const matrix = new Float32Array(IMPOSTOR_FLOATS * 2);
    writeImpostorInstance(matrix, IMPOSTOR_FLOATS, 50, 3.5, -8, 0.6, 1.2, 40, 10, 7);
    expectVec(placeInstance(matrix, IMPOSTOR_FLOATS, [0, 0, 0]), [50, 3.5, -8]);
    // Up stays up, scaled by the copy's scale.
    expectVec(placeInstance(matrix, IMPOSTOR_FLOATS, [0, 8, 0]), [50, 3.5 + 9.6, -8]);
    // Turned like `InstanceBatch.push`: +X goes to (cos, 0, -sin).
    expectVec(placeInstance(matrix, IMPOSTOR_FLOATS, [1, 0, 0]), [
      50 + Math.cos(0.6) * 1.2,
      3.5,
      -8 - Math.sin(0.6) * 1.2,
    ]);
    // The spare row holds the fade and the breeze phase; the first copy is untouched.
    expect([3, 7, 11, 15].map((index) => matrix[IMPOSTOR_FLOATS + index])).toEqual([40, 10, 7, 1]);
    expect(Array.from(matrix.subarray(0, IMPOSTOR_FLOATS)).every((value) => value === 0)).toBe(
      true,
    );
  });
});

describe('impostor crossfade', () => {
  it('fades in linearly over its band', () => {
    expect(impostorFade(30, 37.5, 12.5)).toBe(0);
    expect(impostorFade(37.5, 37.5, 12.5)).toBe(0);
    expect(impostorFade(43.75, 37.5, 12.5)).toBeCloseTo(0.5, 9);
    expect(impostorFade(50, 37.5, 12.5)).toBe(1);
    expect(impostorFade(400, 37.5, 12.5)).toBe(1);
    expect(impostorFade(49, 50, 0)).toBe(0);
    expect(impostorFade(50, 50, 0)).toBe(1);
  });

  it('grows the fuller forest in at full door, and crossfades the rest through the door', () => {
    expect(impostorReveal(43.75, 37.5, 12.5)).toEqual({ door: 0.5, grow: 1 });
    expect(impostorReveal(152.5, 140, -25)).toEqual({ door: 1, grow: 0.5 });
    expect(impostorReveal(200, 140, -25)).toEqual({ door: 1, grow: 1 });
    // Before the band nothing draws, either way.
    expect(impostorReveal(120, 140, -25)).toEqual({ door: 0, grow: 0 });
    expect(impostorReveal(30, 37.5, 12.5)).toEqual({ door: 0, grow: 0 });
  });

  it('draws every pixel exactly once between the near levels and the impostor, in proportion', () => {
    for (const fade of [0, 0.1, 0.25, 0.5, 0.8, 1]) {
      let impostor = 0;
      const side = 64;
      for (let y = 0; y < side; y += 1) {
        for (let x = 0; x < side; x += 1) {
          const noise = ditherNoise(x + 0.5, y + 0.5);
          expect(noise).toBeGreaterThanOrEqual(0);
          expect(noise).toBeLessThan(1);
          // One of the two, never both, never neither: no gap and no double draw.
          expect(impostorDraws(noise, fade)).not.toBe(modelDraws(noise, fade));
          if (impostorDraws(noise, fade)) impostor += 1;
        }
      }
      expect(impostor / (side * side)).toBeCloseTo(fade, 1);
    }
  });
});
