import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE_IDS } from '@deeppull/game-data';
import { beforeAll, describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { localToWorld, townBuilding } from '../../scenes/town/town-layout.ts';
import { squareParts } from '../../scenes/town/town-models.ts';
import type { SolidGeometry } from '../collision/solid-shapes.ts';
import { lampPosts, roadSigns } from '../terrain/furniture.ts';
import { groundSurface, surfaceHeight } from '../terrain/ground-layers.ts';
import { apronCut, buildApronMesh, mergeRoadMeshes } from '../terrain/road-apron.ts';
import { buildRoadMesh } from '../terrain/road-mesh.ts';
import { forwardOf, type Pose } from '../world-layout.ts';
import { pavingOutline, wayOutline } from './access.ts';
import { worldDressing } from './dressing.ts';
import { BUILDING_ENTRANCES, entranceOf, type EntranceModel } from './entrances.ts';
import { outlineGap, type GroundSpot } from './footing.ts';
import { roadFencePanels } from './road-fences.ts';
import {
  LOT_MODEL_BOXES,
  LOT_PATH_WIDTH_METERS,
  outsideRoadSurface,
  roadsideLots,
  townLampPieces,
  type LotPaving,
  type LotPiece,
  type RoadsideLot,
} from './roadside-lots.ts';

/**
 * The footpaths (developer's report: "the paths to the houses still run over the sidewalk"):
 * a lot's footpath ran from 0.3 m inside the carriageway, over the gravel shoulder that reads as
 * the street's sidewalk, to 0.2 m short of the house's box, centered on the box rather than on
 * the steps; and Town's paths ran to the middle of each building's layout box, so the museum's
 * path ran a meter under its steps and the merchant's shop's stopped 0.8 m short of its wall.
 * Now every path starts at the foot of its building's steps or at its threshold, centered on
 * them, as the shipped model measures it (`entrances.ts`); a lot's path ends at the outer edge of
 * the road's shoulder or verge and never reaches onto it; and nothing stands on a path.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');
/** A path starts this close to its entrance, in meters. */
const AT_ENTRANCE = 0.01;
/** A measured entrance agrees with the table this closely, in meters. */
const MEASURED = 0.02;
/** Things up to head height stand in a path's way; eaves and awnings above do not. */
const HEAD_HEIGHT = 2.2;

const LOTS = roadsideLots();
const PATHS: readonly { lot: RoadsideLot; path: LotPaving }[] = LOTS.flatMap((lot) =>
  lot.paving.filter((strip) => strip.kind === 'path').map((path) => ({ lot, path })),
);
/** Town's paths from the square, by the building each leads to. */
const TOWN_PATHS = (['scrap-shop', 'workshop-garage', 'museum'] as const).map((id, index) => {
  const part = squareParts().filter((each) => each.shape === 'box')[index];
  if (part === undefined) throw new Error(`No path to ${id}.`);
  return { id, part };
});

/** A point of a strip in its own frame: x across, z along toward its road end (+Z). */
function stripPoint(strip: Pose & { readonly length: number }, x: number, z: number) {
  return localToWorld(strip, x, z);
}

/** A model's own box on the ground at its pose, foliage and all. */
function fullOutline(piece: LotPiece): GroundSpot[] {
  const box = LOT_MODEL_BOXES[piece.model];
  const s = piece.scale;
  return [
    localToWorld(piece, box.minX * s, box.minZ * s),
    localToWorld(piece, box.maxX * s, box.minZ * s),
    localToWorld(piece, box.maxX * s, box.maxZ * s),
    localToWorld(piece, box.minX * s, box.maxZ * s),
  ];
}

function disc(x: number, z: number, radius: number): GroundSpot[] {
  return Array.from({ length: 12 }, (_, index) => {
    const angle = (index / 12) * Math.PI * 2;
    return { x: x + Math.cos(angle) * radius, z: z + Math.sin(angle) * radius };
  });
}

/**
 * How far out of a model's origin its front reaches across a band of X, below head height: the
 * farthest point of any triangle cut to the band (exact, by clipping each triangle).
 */
function frontWithin(geometry: SolidGeometry, minX: number, maxX: number): number {
  const { positions, indices } = geometry;
  const count = indices === undefined ? positions.length / 9 : indices.length / 3;
  let front = -Infinity;
  type Point = readonly [number, number, number];
  const clip = (polygon: Point[], inside: (p: Point) => number): Point[] => {
    const out: Point[] = [];
    for (let index = 0; index < polygon.length; index += 1) {
      const a = polygon[index];
      const b = polygon[(index + 1) % polygon.length];
      if (a === undefined || b === undefined) continue;
      const da = inside(a);
      const db = inside(b);
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
      }
    }
    return out;
  };
  for (let triangle = 0; triangle < count; triangle += 1) {
    let polygon: Point[] = [0, 1, 2].map((corner) => {
      const vertex =
        indices === undefined ? triangle * 3 + corner : (indices[triangle * 3 + corner] ?? 0);
      return [
        positions[vertex * 3] ?? 0,
        positions[vertex * 3 + 1] ?? 0,
        positions[vertex * 3 + 2] ?? 0,
      ] as const;
    });
    polygon = clip(polygon, (p) => p[0] - minX);
    polygon = clip(polygon, (p) => maxX - p[0]);
    polygon = clip(polygon, (p) => HEAD_HEIGHT - p[1]);
    for (const point of polygon) front = Math.max(front, point[2]);
  }
  return front;
}

describe('the footpaths of the lots', () => {
  it('has a footpath on every house lot', () => {
    expect(PATHS.length).toBeGreaterThan(150);
    for (const lot of LOTS) {
      const house = lot.building.model.startsWith('house-');
      expect(lot.paving.some((strip) => strip.kind === 'path')).toBe(house);
    }
  });

  it('starts every footpath at the foot of its house steps, centered on them', () => {
    for (const { lot, path } of PATHS) {
      const entrance = entranceOf(lot.building.model);
      if (entrance === undefined) throw new Error(`${lot.id} has a path but no entrance.`);
      const foot = localToWorld(lot.building, entrance.x, entrance.z);
      const start = stripPoint(path, 0, -path.length / 2);
      expect(Math.hypot(start.x - foot.x, start.z - foot.z), lot.id).toBeLessThan(AT_ENTRANCE);
      // Straight out of the front: the path runs the way the house faces.
      expect(Math.abs(Math.sin(path.heading - lot.building.heading)), lot.id).toBeLessThan(1e-9);
      expect(path.width).toBe(LOT_PATH_WIDTH_METERS);
    }
  });

  it('ends every footpath at the outer edge of the shoulder or verge, a clean junction', () => {
    for (const { lot, path } of PATHS) {
      const ends = [-path.width / 2, 0, path.width / 2].map((x) => {
        const point = stripPoint(path, x, path.length / 2);
        return outsideRoadSurface(point.x, point.z);
      });
      // Never onto the shoulder, and no lawn between: the nearest corner meets its edge. A
      // path runs straight out of its house, which may stand up to 4 degrees off square to the
      // road on a turned lot or a bend, so its far corner may keep a sliver of lawn of a few
      // centimeters (at most 9 over the whole world).
      for (const off of ends) expect(off, lot.id).toBeGreaterThanOrEqual(-1e-6);
      expect(Math.min(...ends), lot.id).toBeLessThan(0.005);
      expect(Math.max(...ends), lot.id).toBeLessThan(0.1);
      // The shoulder before it stays the way in, open to the road.
      expect(path.mouth, lot.id).toBeGreaterThan(0.3);
      const mouth = wayOutline(path);
      const ahead = forwardOf(path.heading);
      const tip = mouth.reduce((far, point) =>
        point.x * ahead.x + point.z * ahead.z > far.x * ahead.x + far.z * ahead.z ? point : far,
      );
      expect(outsideRoadSurface(tip.x, tip.z), lot.id).toBeLessThan(-0.9);
    }
  });

  it('never draws a footpath over the drawn road, its shoulder, or its verge', () => {
    const cut = apronCut([]);
    const road = groundSurface(
      mergeRoadMeshes(buildRoadMesh(LAKE_IDS, cut.gaps), buildApronMesh(cut.aprons)).positions,
    );
    const step = 0.02;
    let checked = 0;
    for (const { lot, path } of PATHS) {
      // Sampled over the strip's whole top in its own frame, half a step in from its edges.
      let overlap = 0;
      for (let x = -path.width / 2 + step / 2; x < path.width / 2; x += step) {
        for (let z = -path.length / 2 + step / 2; z < path.length / 2; z += step) {
          const point = stripPoint(path, x, z);
          checked += 1;
          if (surfaceHeight(road, point.x, point.z) !== undefined) overlap += 1;
        }
      }
      // At most a sliver along the edge where the drawn ribbon's straight pieces cut a bend.
      expect(overlap * step * step, lot.id).toBeLessThan(0.004);
    }
    expect(checked).toBeGreaterThan(10_000);
  }, 60_000);

  it('keeps every prop off the footpaths, foliage and all', () => {
    const others: { name: string; outline: readonly GroundSpot[] }[] = [
      ...LOTS.flatMap((lot) =>
        lot.props
          .filter((piece) => piece.model !== 'mud-patch')
          .map((piece) => ({ name: `${lot.id} ${piece.model}`, outline: fullOutline(piece) })),
      ),
      ...townLampPieces().map((piece, index) => ({
        name: `Town lamp ${index}`,
        outline: piece.outline,
      })),
      ...worldDressing().map((piece) => ({ name: piece.model, outline: piece.outline })),
      ...lampPosts().map((lamp, index) => ({
        name: `road lamp ${index}`,
        outline: disc(lamp.x, lamp.z, 0.46),
      })),
      ...roadSigns().map((sign) => ({
        name: sign.kind,
        outline: disc(sign.pose.x, sign.pose.z, 0.15),
      })),
      ...roadFencePanels().map((panel, index) => {
        const end = forwardOf(panel.heading);
        return {
          name: `road fence ${index}`,
          outline: [
            { x: panel.x, z: panel.z },
            { x: panel.x + end.x * panel.length, z: panel.z + end.z * panel.length },
          ],
        };
      }),
      // Every other lot's house.
      ...LOTS.map((lot) => ({ name: `${lot.id} house`, outline: lot.building.outline })),
    ];
    for (const { lot, path } of PATHS) {
      const outline = pavingOutline(path);
      for (const other of others) {
        if (other.outline === lot.building.outline) continue;
        expect(outlineGap(outline, other.outline), `${other.name} on ${lot.id}`).toBeGreaterThan(0);
      }
    }
  }, 60_000);
});

describe("Town's paths from the square", () => {
  it('run straight to the entrance of the building each leads to', () => {
    for (const { id, part } of TOWN_PATHS) {
      const building = townBuilding(id);
      const entrance = BUILDING_ENTRANCES[id];
      const foot = localToWorld(building.pose, entrance.x, entrance.z);
      const turn = part.turn ?? 0;
      const ahead = forwardOf(turn);
      // A path runs out of the square (its -Z end) to the building (its +Z end).
      const end = {
        x: part.at[0] + (ahead.x * part.size[2]) / 2,
        z: part.at[2] + (ahead.z * part.size[2]) / 2,
      };
      expect(Math.hypot(end.x - foot.x, end.z - foot.z), id).toBeLessThan(AT_ENTRANCE);
    }
  });
});

const shipped = Object.keys(BUILDING_ENTRANCES).every(
  (model) => modelSlotOf(model as EntranceModel).available,
);

describe.skipIf(!shipped)('the entrances against the shipped models', () => {
  const geometries = new Map<EntranceModel, SolidGeometry>();

  beforeAll(async () => {
    for (const model of Object.keys(BUILDING_ENTRANCES) as EntranceModel[]) {
      const file = readFileSync(path.join(PUBLIC, modelSlotOf(model).path));
      geometries.set(model, await glbGeometry(file));
    }
  });

  it('put each entrance where the model ends across its path, below head height', () => {
    for (const [model, entrance] of Object.entries(BUILDING_ENTRANCES) as [
      EntranceModel,
      (typeof BUILDING_ENTRANCES)[EntranceModel],
    ][]) {
      const geometry = geometries.get(model);
      if (geometry === undefined) throw new Error(`${model} was not read.`);
      const town = TOWN_PATHS.find((each) => each.id === model);
      const half = (town === undefined ? LOT_PATH_WIDTH_METERS : town.part.size[0]) / 2;
      const front = frontWithin(geometry, entrance.x - half, entrance.x + half);
      expect(Math.abs(front - entrance.z), model).toBeLessThan(MEASURED);
    }
  });
});
