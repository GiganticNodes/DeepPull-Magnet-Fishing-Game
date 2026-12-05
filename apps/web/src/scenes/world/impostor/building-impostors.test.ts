import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseImpostorData } from '../../../assets/impostor-data.ts';
import { IMPOSTOR_SLOTS, impostorSlotOf, modelSlotOf } from '../../../assets/manifest.ts';
import { DRESSING_BOXES, DRESSING_MODELS } from '../../../systems/placement/dressing-models.ts';
import { LOT_MODELS, LOT_MODEL_BOXES } from '../../../systems/placement/roadside-lots.ts';
import { TOWN_BUILDINGS } from '../../town/town-layout.ts';
import {
  BUILDING_IMPOSTOR_MODELS,
  BUILDING_VIEW_EDGE,
  fixedBuildingCopies,
} from './building-copies.ts';
import {
  cameraInModel,
  narrowBlend,
  towardCamera,
  viewSamples,
  type Vec3,
  type ViewGrid,
} from './impostor-views.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', '..', 'public');

/** The building layout of the bake (`BUILDING_VIEW_LAYOUT` in the asset pipeline). */
const BUILDINGS: ViewGrid = { azimuths: 16, rows: 3, rowStep: (20 * Math.PI) / 180 };

const DEGREES = Math.PI / 180;

/** The direction toward a camera at azimuth `theta` (from +Z toward +X) and elevation `phi`. */
function direction(thetaDegrees: number, phiDegrees: number): Vec3 {
  const theta = thetaDegrees * DEGREES;
  const phi = phiDegrees * DEGREES;
  return [Math.sin(theta) * Math.cos(phi), Math.sin(phi), Math.cos(theta) * Math.cos(phi)];
}

function weightOf(samples: ReturnType<typeof viewSamples>, column: number, row: number): number {
  return samples
    .filter((sample) => sample.column === column && sample.row === row)
    .reduce((sum, sample) => sum + sample.weight, 0);
}

describe('building impostor views', () => {
  it('shows the one baked view straight on, at full weight', () => {
    // Azimuth 3 of 16 is 67.5 degrees around, on the horizon row.
    const samples = viewSamples(BUILDINGS, direction(67.5, 0));
    expect(weightOf(samples, 3, 0)).toBeCloseTo(1, 9);
    expect(samples.reduce((sum, sample) => sum + sample.weight, 0)).toBeCloseTo(1, 12);
  });

  it('blends the two nearest azimuths by how close each is, 22.5 degrees apart', () => {
    // A quarter of the way from view 3 (67.5) to view 4 (90).
    const samples = viewSamples(BUILDINGS, direction(67.5 + 22.5 / 4, 0));
    expect(weightOf(samples, 3, 0)).toBeCloseTo(0.75, 9);
    expect(weightOf(samples, 4, 0)).toBeCloseTo(0.25, 9);
    // Past the last view it wraps around to the first.
    const wrap = viewSamples(BUILDINGS, direction(360 - 22.5 / 2, 0));
    expect(weightOf(wrap, 15, 0)).toBeCloseTo(0.5, 9);
    expect(weightOf(wrap, 0, 0)).toBeCloseTo(0.5, 9);
  });

  it('blends the horizon and the raised rings for a camera on a hill', () => {
    // A camera 30 m up a hill, 170 m from a house: about 10 degrees above its middle.
    const camera: Vec3 = [0, 30 + 4.6, 170];
    const toward = towardCamera(camera, [0, 4.6, 0]);
    const samples = viewSamples(BUILDINGS, toward);
    const phi = Math.asin(toward[1]) / DEGREES;
    expect(weightOf(samples, 0, 0)).toBeCloseTo(1 - phi / 20, 6);
    expect(weightOf(samples, 0, 1)).toBeCloseTo(phi / 20, 6);
    // From below the horizon and above the top ring the nearest row stands in, never a gap.
    expect(weightOf(viewSamples(BUILDINGS, direction(0, -10)), 0, 0)).toBeCloseTo(1, 9);
    expect(weightOf(viewSamples(BUILDINGS, direction(0, 70)), 0, 2)).toBeCloseTo(1, 9);
  });

  it('shows a building’s nearest view alone except near the middle of a step', () => {
    const narrow: ViewGrid = { ...BUILDINGS, edge: BUILDING_VIEW_EDGE };
    // A quarter of the way to the next azimuth: the nearest view alone, no ghost of the next.
    const quarter = viewSamples(narrow, direction(67.5 + 22.5 / 4, 0));
    expect(weightOf(quarter, 3, 0)).toBeCloseTo(1, 9);
    // Halfway the two share evenly, and the blend stays continuous through the middle.
    const half = viewSamples(narrow, direction(67.5 + 22.5 / 2, 0));
    expect(weightOf(half, 3, 0)).toBeCloseTo(0.5, 9);
    expect(narrowBlend(0.51, BUILDING_VIEW_EDGE) - 0.5).toBeCloseTo(
      0.01 / (1 - 2 * BUILDING_VIEW_EDGE),
      9,
    );
    expect(narrowBlend(BUILDING_VIEW_EDGE, BUILDING_VIEW_EDGE)).toBe(0);
    expect(narrowBlend(1 - BUILDING_VIEW_EDGE, BUILDING_VIEW_EDGE)).toBeCloseTo(1, 12);
    // A camera 10 degrees up a hill sits mid row: still an even blend of the two rows.
    const hill = viewSamples(narrow, direction(0, 10));
    expect(weightOf(hill, 0, 0)).toBeCloseTo(0.5, 9);
    // At 4 degrees up it is the horizon row alone.
    expect(weightOf(viewSamples(narrow, direction(0, 4)), 0, 0)).toBeCloseTo(1, 9);
    // Trees keep the full blend (no edge).
    expect(narrowBlend(0.25)).toBe(0.25);
    for (const samples of [quarter, half, hill]) {
      expect(samples.reduce((sum, sample) => sum + sample.weight, 0)).toBeCloseTo(1, 12);
    }
  });

  it('turns the camera into a copy’s own frame, so a turned house shows its own facade', () => {
    // A house turned a quarter around: a camera due +X of it sees the view of its own +Z front.
    const local = cameraInModel([100, 2, 0], 0, 0, 0, Math.PI / 2, 1);
    const samples = viewSamples(BUILDINGS, towardCamera(local, [0, 2, 0]));
    expect(weightOf(samples, 0, 0)).toBeCloseTo(1, 6);
  });
});

describe('building impostors', () => {
  it('lists every building of the world and nothing else', () => {
    const buildings = new Set<string>([
      ...LOT_MODELS.filter((model) => LOT_MODEL_BOXES[model].kind === 'building'),
      // Town's buildings with a model of their own (the stall and the board are props).
      ...TOWN_BUILDINGS.filter((building) => !['stall', 'board'].includes(building.kind)).map(
        (building) => building.id,
      ),
      // The lake landmarks that are buildings (the waterfall and the rails are not).
      ...DRESSING_MODELS.filter(
        (model) =>
          DRESSING_BOXES[model].kind === 'landmark' && !['waterfall', 'rails'].includes(model),
      ),
    ]);
    expect(new Set(BUILDING_IMPOSTOR_MODELS)).toEqual(buildings);
    // They are the manifest's impostor slots besides the trees.
    expect(IMPOSTOR_SLOTS.map((slot) => slot.id).filter((id) => !id.startsWith('tree-'))).toEqual([
      ...BUILDING_IMPOSTOR_MODELS,
    ]);
  });

  it('has a baked atlas with the building views for every shipped building model', () => {
    for (const model of BUILDING_IMPOSTOR_MODELS) {
      if (!modelSlotOf(model).available) continue;
      const slot = impostorSlotOf(model);
      expect(slot?.available, `${model} has no impostor`).toBe(true);
      if (slot === undefined) continue;
      const file = path.join(PUBLIC, slot.path);
      const data = parseImpostorData(JSON.parse(readFileSync(file, 'utf8')), model);
      expect(data).toMatchObject({
        azimuths: 16,
        elevations: [0, 20, 40],
        frame: 128,
        width: 2048,
        height: 384,
      });
      const folder = path.dirname(file);
      for (const name of [data.albedo, data.normal, data.emissive]) {
        if (name !== undefined) expect(existsSync(path.join(folder, name)), name).toBe(true);
      }
      // The sphere (around the farthest vertex) holds the model's box along every axis.
      for (let axis = 0; axis < 3; axis += 1) {
        expect(((data.max[axis] ?? 0) - (data.min[axis] ?? 0)) / 2).toBeLessThanOrEqual(
          data.radius,
        );
      }
    }
  });

  it('places Town’s buildings and the lots’ buildings where they stand', () => {
    const copies = fixedBuildingCopies();
    const museum = copies.get('museum');
    expect(museum?.town).toHaveLength(1);
    expect(museum?.lots).toHaveLength(0);
    const town = TOWN_BUILDINGS.find((building) => building.id === 'museum');
    expect(museum?.town[0]).toMatchObject({ x: town?.pose.x, z: town?.pose.z, y: 0, scale: 1 });
    // The lots hold dozens of houses.
    const houses = (['house-1', 'house-2', 'house-3', 'house-4'] as const).reduce(
      (sum, model) => sum + (copies.get(model)?.lots.length ?? 0),
      0,
    );
    expect(houses).toBeGreaterThan(50);
  });
});
