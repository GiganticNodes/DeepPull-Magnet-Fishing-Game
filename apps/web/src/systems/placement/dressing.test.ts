import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE_IDS } from '@deeppull/game-data';
import { beforeAll, describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import {
  LOCATION_SLUGS,
  MODEL_SLOTS,
  locationAvailable,
  modelSlotOf,
  type ModelSlotId,
} from '../../assets/manifest.ts';
import { HERDS, homeOf } from '../../entities/animals/habitats.ts';
import { CHARACTER_POSES } from '../../entities/characters/roster.ts';
import { dressingSolids } from '../../scenes/world/dressing-solids.ts';
import {
  BENCH_POSES,
  LAMP_POSES,
  TOWN_BUILDINGS,
  TOWN_PARKING,
  TOWN_SPAWN,
  footprintCorners,
} from '../../scenes/town/town-layout.ts';
import { AUDIT_TOLERANCE_METERS, drawnBounds, uncoveredSides } from '../collision/solid-audit.ts';
import type { SolidGeometry } from '../collision/solid-shapes.ts';
import { groundHeight } from '../terrain/ground.ts';
import { roadEdgeDistance } from '../world-layout.ts';
import {
  DRESSING_BOXES,
  DRESSING_MODELS,
  dressingLevelBounds,
  dressingOutline,
  isWorldScenery,
} from './dressing-models.ts';
import {
  DRESSING_GAP_METERS,
  DRESSING_ROAD_KEEP_METERS,
  DRESSING_SPREAD_METERS,
  SIGNPOST_ROAD_KEEP_METERS,
  buildWorldDressing,
  clearOfDressing,
  dressingLand,
  outlineMiddle,
  worldDressing,
  type DressingPiece,
} from './dressing.ts';
import { outlineGap, type GroundSpot } from './footing.ts';
import { LAKE_DRESSING, lakeDressingPoses } from './lake-dressing.ts';
import { insideConvex, roadsideLots, roadsidePieces } from './roadside-lots.ts';
import { QUALITY_PRESETS } from '../quality.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

const pieces = worldDressing();

/** Points along an outline's edges every 0.25 m, and its middle. */
function edgePoints(outline: readonly GroundSpot[]): GroundSpot[] {
  const points: GroundSpot[] = [outlineMiddle(outline)];
  for (const [index, from] of outline.entries()) {
    const to = outline[(index + 1) % outline.length] ?? from;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 0.25));
    for (let step = 0; step < steps; step += 1) {
      points.push({
        x: from.x + ((to.x - from.x) * step) / steps,
        z: from.z + ((to.z - from.z) * step) / steps,
      });
    }
  }
  return points;
}

const label = (piece: DressingPiece) =>
  `${piece.zone} ${piece.model} at ${piece.x.toFixed(1)}, ${piece.z.toFixed(1)}`;

/** The upgrades, shop goods, the player, and the lakebed catalog: never world props. */
const NEVER_PROPS: readonly ModelSlotId[] = [
  'starter-car',
  'pickup',
  'heavy-truck',
  'crane-truck',
  'tow-truck',
  'magnet-class-1-level-1',
  'magnet-class-4-level-3',
  'rope-hand',
  'cable-winch',
  'cable-crane',
  'detector-level-1',
  'detector-level-3',
  'bomb-kit',
  'map-case',
  'player',
  'cosmetic-001',
  'item-001',
  'item-048',
  'container-049',
  'hazard-058',
  'content-101',
];

describe('what may stand in the world', () => {
  it('keeps every upgrade, shop good, the player, and the lakebed catalog out', () => {
    for (const id of NEVER_PROPS) expect(isWorldScenery(id), id).toBe(false);
    for (const slot of MODEL_SLOTS) {
      if (['items', 'containers', 'hazards', 'contents', 'cosmetics'].includes(slot.group)) {
        expect(isWorldScenery(slot.id), slot.id).toBe(false);
      }
    }
    for (const id of ['ambient-car-1', 'bench', 'lighthouse', 'house-2', 'duck'] as const) {
      expect(isWorldScenery(id), id).toBe(true);
    }
  });

  it('dresses the world with scenery only, wherever anything is placed', () => {
    const placed = new Set<string>([
      ...DRESSING_MODELS,
      ...pieces.map((piece) => piece.model),
      ...LAKE_IDS.flatMap((lakeId) => LAKE_DRESSING[lakeId].map((spot) => spot.model)),
      ...roadsidePieces().map((piece) => piece.model),
      ...TOWN_BUILDINGS.map((building) => building.id),
    ]);
    for (const id of placed) expect(isWorldScenery(id as ModelSlotId), id).toBe(true);
  });

  it('places nothing of the excluded kinds in the layouts of the locations', () => {
    for (const slug of LOCATION_SLUGS) {
      if (!locationAvailable(slug)) continue;
      const layout = JSON.parse(
        readFileSync(path.join(PUBLIC, 'assets', 'locations', `${slug}.json`), 'utf8'),
      ) as { placements: { slot: string | null }[] };
      for (const placement of layout.placements) {
        if (placement.slot === null) continue;
        expect(isWorldScenery(placement.slot as ModelSlotId), `${slug} ${placement.slot}`).toBe(
          true,
        );
      }
    }
  });
});

describe('the dressing of the region', () => {
  it('is the same on every client', () => {
    const again = buildWorldDressing();
    expect(again.length).toBe(pieces.length);
    expect(JSON.stringify(again)).toBe(JSON.stringify(pieces));
  });

  it('dresses Town, the yards, and the roadsides with every kind of scenery prop', () => {
    const zones = new Map<string, number>();
    for (const piece of pieces) zones.set(piece.zone, (zones.get(piece.zone) ?? 0) + 1);
    expect(zones.get('town') ?? 0).toBeGreaterThanOrEqual(25);
    expect(zones.get('yard') ?? 0).toBeGreaterThanOrEqual(400);
    expect(zones.get('roadside') ?? 0).toBeGreaterThanOrEqual(150);
    // Town's market row stands beside the street vendor's stall.
    const stalls = pieces.filter(
      (piece) => piece.zone === 'town' && piece.model === 'market-stall',
    );
    expect(stalls.length).toBeGreaterThanOrEqual(3);
    // Every dressing model stands somewhere: on the region or on a lake shore.
    const lakeModels = LAKE_IDS.flatMap((lakeId) =>
      LAKE_DRESSING[lakeId].map((spot) => spot.model),
    );
    for (const model of DRESSING_MODELS) {
      const used = pieces.some((piece) => piece.model === model) || lakeModels.includes(model);
      expect(used, model).toBe(true);
    }
  });

  it('keeps every piece apart from the others', () => {
    const sorted = [...pieces].sort((a, b) => a.x - b.x);
    for (const [index, piece] of sorted.entries()) {
      for (let next = index + 1; next < sorted.length; next += 1) {
        const other = sorted[next];
        if (other === undefined || other.x - piece.x > 12) break;
        if (Math.abs(other.z - piece.z) > 12) continue;
        expect(
          outlineGap(piece.outline, other.outline),
          `${label(piece)} and ${label(other)}`,
        ).toBeGreaterThanOrEqual(DRESSING_GAP_METERS - 1e-6);
      }
    }
  });

  it('keeps off the roads, with the curb strip free for people and traffic', () => {
    for (const piece of pieces) {
      let nearest = Infinity;
      for (const point of edgePoints(piece.outline)) {
        nearest = Math.min(nearest, roadEdgeDistance(point.x, point.z));
      }
      // A junction's signpost stands on the verge of its corner, past the traffic shoulder.
      const keep =
        piece.zone === 'junction' ? SIGNPOST_ROAD_KEEP_METERS : DRESSING_ROAD_KEEP_METERS;
      expect(nearest, label(piece)).toBeGreaterThanOrEqual(keep - 0.05);
    }
  });

  it('stands on dry land, never in a lake area, the water, or a channel', () => {
    for (const piece of pieces) {
      for (const point of edgePoints(piece.outline)) {
        expect(dressingLand(point.x, point.z), label(piece)).toBe(true);
      }
    }
  });

  it('stands at the lowest ground under it, on nearly level ground', () => {
    for (const piece of pieces) {
      const heights = edgePoints(piece.outline).map((point) => groundHeight(point.x, point.z));
      const low = Math.min(...heights);
      const spread = DRESSING_BOXES[piece.model].kind === 'small' ? DRESSING_SPREAD_METERS : 0.6;
      expect(piece.y, label(piece)).toBeCloseTo(low, 0);
      expect(piece.y, label(piece)).toBeGreaterThanOrEqual(-0.05);
      expect(Math.max(...heights) - low, label(piece)).toBeLessThanOrEqual(spread + 0.1);
    }
  });

  it('keeps out of the lots, except the clutter of a lot in its own yard', () => {
    const lots = roadsideLots();
    const lotPieces = roadsidePieces();
    for (const piece of pieces) {
      for (const lotPiece of lotPieces) {
        if (Math.hypot(lotPiece.x - piece.x, lotPiece.z - piece.z) > 25) continue;
        expect(outlineGap(piece.outline, lotPiece.outline), label(piece)).toBeGreaterThan(0.25);
      }
      const middle = outlineMiddle(piece.outline);
      const yards = lots.filter((lot) => insideConvex(lot.yard, middle.x, middle.z));
      if (piece.zone === 'yard') continue;
      expect(
        yards.map((lot) => lot.id),
        label(piece),
      ).toEqual([]);
    }
  });

  it("keeps clear of Town's buildings, lamps, benches, people, parking, spawn, and the herds", () => {
    for (const piece of pieces) {
      for (const building of TOWN_BUILDINGS) {
        expect(outlineGap(piece.outline, footprintCorners(building)), label(piece)).toBeGreaterThan(
          1,
        );
      }
      for (const pose of [...LAMP_POSES, ...BENCH_POSES, TOWN_PARKING, TOWN_SPAWN]) {
        const middle = outlineMiddle(piece.outline);
        expect(Math.hypot(middle.x - pose.x, middle.z - pose.z), label(piece)).toBeGreaterThan(1);
      }
      for (const pose of Object.values(CHARACTER_POSES)) {
        for (const point of piece.outline) {
          expect(Math.hypot(point.x - pose.x, point.z - pose.z), label(piece)).toBeGreaterThan(1.5);
        }
      }
      for (const herd of HERDS) {
        const home = homeOf(herd);
        for (const point of piece.outline) {
          expect(Math.hypot(point.x - home.x, point.z - home.z), label(piece)).toBeGreaterThan(
            herd.radius,
          );
        }
      }
    }
  });

  it('keeps the scattered trees and rocks off every piece', () => {
    for (const piece of pieces) {
      const middle = outlineMiddle(piece.outline);
      expect(clearOfDressing(middle.x, middle.z, 0.5), label(piece)).toBe(false);
    }
    // Far from any piece, the scatter grows as before.
    expect(clearOfDressing(5000, 5000, 1)).toBe(true);
  });

  it('measures each piece by its outline', () => {
    for (const piece of pieces.slice(0, 50)) {
      const outline = dressingOutline(piece.model, piece, piece.scale);
      expect(outline).toEqual(piece.outline);
    }
  });

  it('culls clutter by about 45 m and larger props by about 60 m on medium', () => {
    const medium = QUALITY_PRESETS.medium;
    expect(dressingLevelBounds('small', medium, 2).at(-1)).toBeLessThanOrEqual(50);
    expect(dressingLevelBounds('medium', medium, 2).at(-1)).toBeLessThanOrEqual(60);
    expect(dressingLevelBounds('landmark', medium, 3).at(-1)).toBe(medium.loadRadius);
    // A model with fewer levels draws its coarsest as far as its class is drawn.
    expect(dressingLevelBounds('small', medium, 1)).toEqual([
      dressingLevelBounds('small', medium, 2).at(-1),
    ]);
  });
});

const shipped = DRESSING_MODELS.every((model) => modelSlotOf(model).available);

describe.skipIf(!shipped)('the dressing against the shipped models', () => {
  const geometries = new Map<string, SolidGeometry>();

  beforeAll(async () => {
    for (const model of DRESSING_MODELS) {
      const file = readFileSync(path.join(PUBLIC, modelSlotOf(model).path));
      geometries.set(model, await glbGeometry(file));
    }
  });

  it('measures each model as the files are', () => {
    for (const model of DRESSING_MODELS) {
      const positions = geometries.get(model)?.positions ?? new Float32Array();
      const bounds = drawnBounds(positions, { x: 0, y: 0, z: 0, heading: 0, sx: 1, sy: 1, sz: 1 });
      const box = DRESSING_BOXES[model];
      expect(box.minX, model).toBeCloseTo(bounds.minX, 1);
      expect(box.maxX, model).toBeCloseTo(bounds.maxX, 1);
      expect(box.minZ, model).toBeCloseTo(bounds.minZ, 1);
      expect(box.maxZ, model).toBeCloseTo(bounds.maxZ, 1);
      expect(box.height, model).toBeCloseTo(bounds.maxY, 1);
    }
  });

  it('gives every collider a place inside what is drawn for it', () => {
    // Every scale a model is placed at, region and lakes, measured in the copy's own frame.
    const scales = new Map<string, Set<number>>();
    for (const piece of [...pieces, ...LAKE_IDS.flatMap((lakeId) => lakeDressingPoses(lakeId))]) {
      const set = scales.get(piece.model) ?? new Set<number>();
      set.add(piece.scale);
      scales.set(piece.model, set);
    }
    for (const model of DRESSING_MODELS) {
      const geometry = geometries.get(model);
      if (geometry === undefined) continue;
      for (const scale of scales.get(model) ?? []) {
        const copy = { x: 0, y: 0, z: 0, heading: 0, scale };
        const drawn = drawnBounds(geometry.positions, {
          ...copy,
          sx: scale,
          sy: scale,
          sz: scale,
        });
        for (const placed of dressingSolids('audit', model, [copy], geometry, () => geometry)) {
          expect(uncoveredSides(placed.solid, drawn, AUDIT_TOLERANCE_METERS), placed.key).toBe(
            undefined,
          );
        }
      }
    }
  });

  it('collides with every rock, bench, stall, tent, canoe, parked car, and landmark', () => {
    for (const model of [
      'rock-large',
      'bench',
      'market-stall',
      'camping-tent',
      'canoe',
      'ambient-car-1',
      'lighthouse',
      'quarry-structures',
      'rails',
      'waterfall',
    ] as const) {
      const geometry = geometries.get(model);
      if (geometry === undefined) continue;
      const solids = dressingSolids(
        'audit',
        model,
        [{ x: 0, y: 0, z: 0, heading: 0, scale: 1 }],
        geometry,
        () => geometry,
      );
      expect(solids.length, model).toBe(1);
    }
    // Bushes, mud, and campfires stay passable.
    for (const model of ['bush', 'mud-patch', 'campfire'] as const) {
      const geometry = geometries.get(model);
      if (geometry === undefined) continue;
      expect(
        dressingSolids(
          'audit',
          model,
          [{ x: 0, y: 0, z: 0, heading: 0, scale: 1 }],
          geometry,
          () => geometry,
        ),
      ).toEqual([]);
    }
  });
});
