import { LAKE_IDS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { roadsideLots } from '../../systems/placement/roadside-lots.ts';
import { drawnGroundHeight } from '../../systems/terrain/drawn-ground.ts';
import {
  GROUND_LAYER_GAP,
  groundSurface,
  layerGap,
  surfaceHeight,
  type GroundSurface,
} from '../../systems/terrain/ground-layers.ts';
import { apronCut, buildApronMesh, mergeRoadMeshes } from '../../systems/terrain/road-apron.ts';
import { buildRoadMesh, type RoadGap } from '../../systems/terrain/road-mesh.ts';
import { bridgeOf } from '../../systems/world-layout.ts';
import { squarePaving } from '../town/town-models.ts';
import { openGround } from './paving-exposure.ts';
import { buildPavingMesh, type PavingPiece } from './paving-mesh.ts';
import { lotPaving } from './roadside-paving.ts';

/**
 * The thin ground layers of Town and the roadside lots never share a surface and never cross
 * (`ground-layers.ts`): wherever two of them are drawn over the same spot, the upper one lies at
 * least `GROUND_LAYER_GAP` over the lower one. Measured on the triangles the game draws (the
 * paving meshes of `paving-mesh.ts`, with their edge bands): Town's square and its paths (the stripes at the Town spawn were a path drawn on the square at its
 * height), the roads in both states of the Bridge Creek scene, every lot's slabs, and the
 * terrain under them.
 */

/** Samples every this many meters: finer than the narrowest overlap a layer may have. */
const STEP = 0.05;
const AT_LEAST = GROUND_LAYER_GAP - 1e-6;

function roadSurfaces(): GroundSurface[] {
  const span = bridgeOf(1);
  const states: RoadGap[][] = [[]];
  if (span !== undefined) states.push([{ lakeId: 1, start: span.start, end: span.end }]);
  return states.map((gaps) => {
    const cut = apronCut(gaps);
    return groundSurface(
      mergeRoadMeshes(buildRoadMesh(LAKE_IDS, cut.gaps), buildApronMesh(cut.aprons)).positions,
    );
  });
}

const ROADS = roadSurfaces();
const drawn = (piece: PavingPiece, cell?: number) =>
  groundSurface(buildPavingMesh([piece], openGround).positions, cell);
const [SQUARE_PIECE, ...PATH_PIECES] = squarePaving();
const SQUARE = groundSurface(
  SQUARE_PIECE === undefined ? [] : buildPavingMesh([SQUARE_PIECE], openGround).positions,
);
const PATHS = PATH_PIECES.map((piece) => drawn(piece));
const LOTS = lotPaving(roadsideLots()).map((piece) => drawn(piece, 2));

/** The least height of a layer over the drawn terrain, sampled over its whole top. */
function clearanceOverTerrain(layer: GroundSurface, step = 0.25): number {
  let least = Infinity;
  for (let x = layer.minX + step / 2; x <= layer.maxX; x += step) {
    for (let z = layer.minZ + step / 2; z <= layer.maxZ; z += step) {
      const height = surfaceHeight(layer, x, z);
      if (height !== undefined) least = Math.min(least, height - drawnGroundHeight(x, z));
    }
  }
  return least;
}

function boxesMeet(a: GroundSurface, b: GroundSurface): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minZ <= b.maxZ && b.minZ <= a.maxZ;
}

describe('Town ground layers', () => {
  it('has a square and three paths', () => {
    expect(SQUARE.cells.size).toBeGreaterThan(0);
    expect(PATHS).toHaveLength(3);
  });

  it('starts every path under the square, one gap lower, with no grass between', () => {
    for (const path of PATHS) {
      const gap = layerGap(path, SQUARE, STEP);
      expect(gap.overlap).toBeGreaterThan(0);
      expect(gap.gap).toBeGreaterThanOrEqual(AT_LEAST);
    }
  });

  it('keeps the square and its paths one gap under every road that crosses them', () => {
    for (const road of ROADS) {
      const square = layerGap(SQUARE, road, STEP);
      expect(square.overlap).toBeGreaterThan(0);
      expect(square.gap).toBeGreaterThanOrEqual(AT_LEAST);
      for (const path of PATHS) {
        const gap = layerGap(path, road, STEP);
        if (gap.overlap > 0) expect(gap.gap).toBeGreaterThanOrEqual(AT_LEAST);
      }
    }
  });

  it('keeps the square and its paths one gap over the terrain', () => {
    expect(clearanceOverTerrain(SQUARE, 0.5)).toBeGreaterThanOrEqual(AT_LEAST);
    for (const path of PATHS) expect(clearanceOverTerrain(path)).toBeGreaterThanOrEqual(AT_LEAST);
  });
});

describe('roadside lot slabs', () => {
  it('has slabs to check', () => {
    expect(LOTS.length).toBeGreaterThan(50);
  });

  it('lie one gap under every road that crosses their road ends', () => {
    let crossed = 0;
    for (const road of ROADS) {
      for (const [index, lot] of LOTS.entries()) {
        const gap = layerGap(lot, road, STEP);
        if (gap.overlap === 0) continue;
        crossed += 1;
        expect(
          gap.gap,
          `slab ${index} at ${gap.x.toFixed(2)}, ${gap.z.toFixed(2)}`,
        ).toBeGreaterThanOrEqual(AT_LEAST);
      }
    }
    // Every slab but the footpaths starts on the road's edge: the check sees them. Footpaths
    // stop at the outer edge of the shoulder (`footpaths.test.ts`).
    const reaching = roadsideLots()
      .flatMap((lot) => lot.paving)
      .filter((strip) => strip.kind !== 'path').length;
    expect(crossed).toBeGreaterThan(reaching);
  });

  it('never share a height with another slab, Town square, or a Town path they overlap', () => {
    const others: GroundSurface[] = [SQUARE, ...PATHS];
    for (const [index, lot] of LOTS.entries()) {
      for (const other of [...LOTS.slice(index + 1), ...others]) {
        if (!boxesMeet(lot, other)) continue;
        const gap = layerGap(lot, other, STEP);
        if (gap.overlap === 0) continue;
        expect(
          Math.abs(gap.gap),
          `slab ${index} at ${gap.x.toFixed(2)}, ${gap.z.toFixed(2)}`,
        ).toBeGreaterThanOrEqual(AT_LEAST);
      }
    }
  });

  it('lie one gap over the terrain', () => {
    for (const [index, lot] of LOTS.entries()) {
      expect(clearanceOverTerrain(lot), `slab ${index}`).toBeGreaterThanOrEqual(AT_LEAST);
    }
  });
});
