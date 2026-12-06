import { describe, expect, it } from 'vitest';

import { GROUND_LAYER_GAP } from '../../systems/terrain/ground-layers.ts';
import { PAVING_LOOKS } from '../world/paving-look.ts';
import {
  MAX_PAVING_STAINS,
  PAVING_MATERIALS,
  pavingUniforms,
  stainUniform,
} from '../world/paving-material.ts';
import { buildPavingMesh, convexHull } from '../world/paving-mesh.ts';
import {
  STATION_SLAB_HALF_X,
  STATION_SLAB_HALF_Z,
  STATION_SLAB_TOP,
  STATION_STAINS_LOCAL,
  stationOilStains,
  stationSlabOutline,
  stationSlabPiece,
} from './station-slab.ts';
import { townBuilding } from './town-layout.ts';

/** The model's slab top on its finest and its third level (measured from `fuel-station.glb`). */
const MODEL_TOP = { halfX: [5.691, 5.29], halfZ: [4.229, 4.247] };
/** The pump islands in the model's frame. */
const ISLANDS = [
  { x0: -3.69, x1: -0.7, z0: 1.19, z1: 3.67 },
  { x0: 1.1, x1: 3.9, z0: 1.19, z1: 3.67 },
];

describe('fuel station slab (bug 117)', () => {
  it('lies a layer gap over the model slab top, inside it on every level of the model', () => {
    const piece = stationSlabPiece();
    expect(piece.kind).toBe('station');
    expect(piece.top).toBeCloseTo(STATION_SLAB_TOP + GROUND_LAYER_GAP);
    expect(STATION_SLAB_HALF_X).toBeLessThanOrEqual(Math.min(...MODEL_TOP.halfX));
    expect(STATION_SLAB_HALF_Z).toBeLessThanOrEqual(Math.min(...MODEL_TOP.halfZ));
    const outline = stationSlabOutline();
    // Convex, as the paving mesh needs.
    expect(convexHull(outline)).toHaveLength(outline.length);
    const { pose } = townBuilding('fuel-station');
    for (const [x, z] of piece.outline) {
      expect(Math.hypot(x - pose.x, z - pose.z)).toBeLessThanOrEqual(
        Math.hypot(STATION_SLAB_HALF_X, STATION_SLAB_HALF_Z) + 1e-9,
      );
    }
  });

  it('frays every edge into the model rim', () => {
    const mesh = buildPavingMesh([stationSlabPiece()], () => true);
    let exposed = 0;
    for (let vertex = 0; vertex < mesh.vertexCount; vertex += 1) {
      if ((mesh.colors[vertex * 4 + 1] ?? 1) === 0) exposed += 1;
    }
    expect(exposed).toBeGreaterThan(0);
    expect(PAVING_LOOKS.station.ragged).toBeGreaterThan(0);
  });

  it('stains the slab where cars stand at the pumps, never on an island top', () => {
    expect(STATION_STAINS_LOCAL.length).toBeLessThanOrEqual(MAX_PAVING_STAINS);
    for (const stain of STATION_STAINS_LOCAL) {
      expect(Math.abs(stain.x)).toBeLessThan(STATION_SLAB_HALF_X);
      expect(Math.abs(stain.z)).toBeLessThan(STATION_SLAB_HALF_Z);
      const onIsland = ISLANDS.some(
        (island) =>
          stain.x > island.x0 && stain.x < island.x1 && stain.z > island.z0 && stain.z < island.z1,
      );
      expect(onIsland).toBe(false);
      expect(stain.strength).toBeGreaterThan(0);
      expect(stain.strength).toBeLessThanOrEqual(1);
    }
    const { pose } = townBuilding('fuel-station');
    const world = stationOilStains();
    expect(world).toHaveLength(STATION_STAINS_LOCAL.length);
    // At heading 0 the model's frame is the world's, moved to the station.
    expect(pose.heading).toBe(0);
    expect(world[0]?.x).toBeCloseTo(pose.x + (STATION_STAINS_LOCAL[0]?.x ?? 0));
    expect(world[0]?.z).toBeCloseTo(pose.z + (STATION_STAINS_LOCAL[0]?.z ?? 0));
  });

  it('draws the stains with the station kind only', () => {
    expect(PAVING_MATERIALS.station.name).toBe('paving-station');
    expect(pavingUniforms('station', 'high').uPaveStain).toEqual([1]);
    for (const kind of ['stone', 'gravel', 'concrete', 'asphalt', 'earth'] as const) {
      expect(pavingUniforms(kind, 'high').uPaveStain).toEqual([0]);
    }
    const values = stainUniform(stationOilStains());
    expect(values).toHaveLength(MAX_PAVING_STAINS * 4);
    const first = stationOilStains()[0];
    expect(values.slice(0, 4)).toEqual([first?.x, first?.z, first?.radius, first?.strength]);
    // Empty slots have no radius: the shader skips them.
    expect(stainUniform([])).toEqual(Array.from({ length: MAX_PAVING_STAINS * 4 }, () => 0));
  });
});
