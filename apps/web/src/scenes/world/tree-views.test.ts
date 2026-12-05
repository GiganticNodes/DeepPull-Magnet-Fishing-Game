import { describe, expect, it } from 'vitest';

import {
  cameraInModel,
  towardCamera,
  viewSamples,
  type Vec3,
  type ViewGrid,
} from './impostor/impostor-views.ts';

/** The trees' atlas: 12 azimuths, rows at 0, 25, and 50 degrees, blended across every step. */
const TREES: ViewGrid = { azimuths: 12, rows: 3, rowStep: (25 * Math.PI) / 180 };
const CENTER: Vec3 = [0, 4, 0.4];

/** The share of every atlas cell a camera sees, as one array. */
function shares(camera: Vec3, heading = 0.8, scale = 1.2): number[] {
  const cells = new Array<number>(TREES.azimuths * TREES.rows).fill(0);
  const local = cameraInModel(camera, 5, 0, -3, heading, scale);
  for (const sample of viewSamples(TREES, towardCamera(local, CENTER))) {
    const index = sample.row * TREES.azimuths + sample.column;
    cells[index] = (cells[index] ?? 0) + sample.weight;
  }
  return cells;
}

function largestChange(a: readonly number[], b: readonly number[]): number {
  return Math.max(...a.map((value, index) => Math.abs(value - (b[index] ?? 0))));
}

describe('tree impostor views', () => {
  it('keep the same views and shares while the camera walks straight at a tree', () => {
    // Eye height 1.7 m above the trunk base, approaching from 250 m to the swap at 42.5 m.
    // The crown's center stands a little off the trunk, so the shares drift by a hair.
    const first = shares([5 + 250 * 0.6, 1.7, -3 + 250 * 0.8]);
    for (let distance = 250; distance >= 42; distance -= 0.5) {
      const now = shares([5 + distance * 0.6, 1.7, -3 + distance * 0.8]);
      expect(largestChange(first, now), `${distance} m`).toBeLessThan(0.01);
    }
  });

  it('blend the neighbouring views without a jump while the camera goes around a tree', () => {
    let previous = shares([5 + 45, 1.7, -3]);
    for (let degree = 1; degree <= 360; degree += 1) {
      const angle = (degree * Math.PI) / 180;
      const now = shares([5 + 45 * Math.cos(angle), 1.7, -3 + 45 * Math.sin(angle)]);
      expect(now.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 9);
      // One degree moves about 1/30 of the share between two views 30 degrees apart (a little
      // more: the camera circles the trunk, the views the crown's center beside it).
      expect(largestChange(previous, now), `${degree} degrees`).toBeLessThan(1.1 / 30);
      previous = now;
    }
  });

  it('blend the rows without a jump while the camera climbs over a tree', () => {
    let previous = shares([5 + 40, -10, -3]);
    for (let height = -9.5; height <= 80; height += 0.5) {
      const now = shares([5 + 40, height, -3]);
      expect(largestChange(previous, now), `${height} m up`).toBeLessThan(0.03);
      previous = now;
    }
  });
});
