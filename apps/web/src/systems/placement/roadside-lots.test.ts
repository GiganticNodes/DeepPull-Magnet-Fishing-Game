import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE_IDS } from '@deeppull/game-data';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { HERDS, homeOf } from '../../entities/animals/habitats.ts';
import { glbGeometry } from '../../assets/glb-geometry.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { lotPieceSolids } from '../../scenes/world/roadside-solids.ts';
import {
  BENCH_POSES,
  LAMP_POSES,
  SQUARE_RADIUS_METERS,
  TOWN_BUILDINGS,
  TOWN_CHARACTER_POSES,
  TOWN_PARKING,
  TOWN_SPAWN,
  footprintCorners,
  localToWorld,
} from '../../scenes/town/town-layout.ts';
import { buildingFootprints } from '../../screens/map/map-geometry.ts';
import { AUDIT_TOLERANCE_METERS, drawnBounds, uncoveredSides } from '../collision/solid-audit.ts';
import { TERRACED_SLOTS } from '../collision/solid-rules.ts';
import type { SolidGeometry } from '../collision/solid-shapes.ts';
import { QUALITY_PRESETS } from '../quality.ts';
import { CHUNK_METERS } from '../terrain/chunks.ts';
import { lampPosts } from '../terrain/furniture.ts';
import { biomeWeights, emptyWeights } from '../terrain/biomes.ts';
import { groundHeight } from '../terrain/ground.ts';
import { SCATTER_KINDS, SCATTER_STRIDE, scatterChunk } from '../terrain/scatter.ts';
import { palmAllowed } from '../terrain/tree-mix.ts';
import {
  TOWN_RADIUS_METERS,
  areaAt,
  forwardOf,
  nearChannel,
  placeOf,
  pointAlong,
  roadEdgeDistance,
  roadLength,
} from '../world-layout.ts';
import { outlineGap, type GroundSpot } from './footing.ts';
import { roadFencePanels } from './road-fences.ts';
import {
  LOT_NEAR_METERS,
  LOT_REFRESH_RADIANS,
  LOT_VIEW_MARGIN_RADIANS,
  lotInView,
  lotLevelAt,
  lotLevelBounds,
  lotLevelCasts,
  lotViewOf,
  lotViewTurn,
} from './lot-levels.ts';
import {
  BUILDING_GAP_METERS,
  BUILDING_ROAD_METERS,
  FOOTING_SPREAD_METERS,
  LOT_MODELS,
  LOT_MODEL_BOXES,
  PROP_GAP_METERS,
  PROP_ROAD_METERS,
  clearOfLots,
  insideConvex,
  ornateLampHeading,
  roadsideFootprints,
  roadsideLots,
  roadsidePieces,
  townLampPieces,
  type LotPiece,
} from './roadside-lots.ts';
import { SETTLEMENTS } from './settlements.ts';

/** The grid the terraces of the houses are measured on. */
const TERRACE_CELL_METERS = TERRACED_SLOTS['house-1']?.cell ?? 0.1;

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

/** Points over a convex outline every `spacing` meters: edges and inside. */
function dense(outline: readonly GroundSpot[], spacing = 1): GroundSpot[] {
  const points: GroundSpot[] = [];
  for (let index = 0; index < outline.length; index += 1) {
    const a = outline[index];
    const b = outline[(index + 1) % outline.length];
    if (a === undefined || b === undefined) continue;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / spacing));
    for (let step = 0; step < steps; step += 1) {
      points.push({ x: a.x + ((b.x - a.x) * step) / steps, z: a.z + ((b.z - a.z) * step) / steps });
    }
  }
  const xs = outline.map((point) => point.x);
  const zs = outline.map((point) => point.z);
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += spacing) {
    for (let z = Math.min(...zs); z <= Math.max(...zs); z += spacing) {
      if (insideConvex(outline, x, z)) points.push({ x, z });
    }
  }
  return points;
}

function disc(x: number, z: number, radius: number): GroundSpot[] {
  return Array.from({ length: 12 }, (_, index) => {
    const angle = (index / 12) * Math.PI * 2;
    return { x: x + Math.cos(angle) * radius, z: z + Math.sin(angle) * radius };
  });
}

const lots = roadsideLots();
const pieces = roadsidePieces();
const isBuilding = (piece: LotPiece) => LOT_MODEL_BOXES[piece.model].kind === 'building';

describe('the roadside lots', () => {
  it('fills every settlement, Town densest', () => {
    expect(lots.length).toBeGreaterThan(150);
    for (const settlement of SETTLEMENTS) {
      const count = lots.filter((lot) => lot.settlement === settlement.id).length;
      expect(count, settlement.id).toBeGreaterThanOrEqual(settlement.style === 'farm' ? 3 : 6);
    }
    const lotsPer100m = (id: string) => {
      const settlement = SETTLEMENTS.find((candidate) => candidate.id === id);
      if (settlement === undefined) throw new Error(id);
      const count = lots.filter((lot) => lot.settlement === id).length;
      return (count / (settlement.to - settlement.from)) * 100;
    };
    expect(lotsPer100m('town-north')).toBeGreaterThan(lotsPer100m('north-hamlet'));
    expect(lotsPer100m('north-hamlet')).toBeGreaterThan(lotsPer100m('pond-farms'));
  });

  it('is deterministic', async () => {
    vi.resetModules();
    const again = await import('./roadside-lots.ts');
    expect(JSON.stringify(again.roadsideLots())).toBe(JSON.stringify(lots));
  });

  it('uses only shipped models', () => {
    for (const model of LOT_MODELS) expect(modelSlotOf(model).available, model).toBe(true);
  });

  it('keeps every lot within its settlement, and lake and town positions as they are', () => {
    for (const lot of lots) {
      const settlement = SETTLEMENTS.find((candidate) => candidate.id === lot.settlement);
      expect(settlement).toBeDefined();
      if (settlement === undefined) continue;
      expect(lot.meters).toBeGreaterThanOrEqual(settlement.from);
      expect(lot.meters).toBeLessThanOrEqual(settlement.to);
    }
    expect(placeOf(0)).toEqual({ x: 0, z: 0 });
    expect(LAKE_IDS.map((lakeId) => Math.round(roadLength(lakeId)))).toEqual([
      800, 1500, 1200, 2500,
    ]);
  });

  it('sets every building back from the road edge by a small, consistent distance', () => {
    for (const lot of lots) {
      const { building } = lot;
      const box = LOT_MODEL_BOXES[building.model];
      const front = localToWorld(building, (box.minX + box.maxX) / 2, box.maxZ);
      const edge = roadEdgeDistance(front.x, front.z);
      expect(edge, lot.id).toBeGreaterThanOrEqual(2.5);
      expect(edge, lot.id).toBeLessThanOrEqual(9);
      expect(lot.setback, lot.id).toBeGreaterThanOrEqual(3);
      expect(lot.setback, lot.id).toBeLessThanOrEqual(8.5);
    }
  });

  it('turns every building to face its road', () => {
    for (const lot of lots) {
      const road = pointAlong(lot.lakeId, lot.meters);
      const dx = road.x - lot.building.x;
      const dz = road.z - lot.building.z;
      const length = Math.hypot(dx, dz);
      const facing = forwardOf(lot.building.heading);
      expect((facing.x * dx + facing.z * dz) / length, lot.id).toBeGreaterThan(0.95);
    }
  });

  it('keeps every piece off the roads, the lakes, the channels, and the water', () => {
    const wrong: string[] = [];
    for (const piece of pieces) {
      const clearance = isBuilding(piece) ? BUILDING_ROAD_METERS : PROP_ROAD_METERS;
      for (const point of dense(piece.outline)) {
        const where = `${piece.model} at ${point.x.toFixed(1)}, ${point.z.toFixed(1)}`;
        if (roadEdgeDistance(point.x, point.z) < clearance - 0.01) wrong.push(`${where}: road`);
        const area = areaAt(point.x, point.z);
        if (area !== undefined && area !== 0) wrong.push(`${where}: lake area`);
        if (nearChannel(point.x, point.z, 3)) wrong.push(`${where}: channel`);
        if (groundHeight(point.x, point.z) < -0.06) wrong.push(`${where}: water`);
      }
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it('plants garden palms only on the City River urban bank, as the scatter does', () => {
    const weights = emptyWeights();
    const palms = pieces.filter((piece) => piece.model === 'tree-palm');
    const astray = palms.filter(
      (piece) => !palmAllowed(piece.x, piece.z, biomeWeights(piece.x, piece.z, weights)),
    );
    expect(astray.map((piece) => `${String(piece.x)},${String(piece.z)}`)).toEqual([]);
    // The urban lots still grow garden trees: broadleaf where palms may not stand.
    expect(pieces.some((piece) => piece.model === 'tree-broadleaf')).toBe(true);
  });

  it('never lets two pieces overlap, and keeps buildings apart', () => {
    for (let i = 0; i < pieces.length; i += 1) {
      const a = pieces[i];
      if (a === undefined) continue;
      for (let j = i + 1; j < pieces.length; j += 1) {
        const b = pieces[j];
        if (b === undefined) continue;
        if (Math.hypot(a.x - b.x, a.z - b.z) > 30) continue;
        const gap = isBuilding(a) && isBuilding(b) ? BUILDING_GAP_METERS : PROP_GAP_METERS;
        expect(outlineGap(a.outline, b.outline), `${a.model} and ${b.model}`).toBeGreaterThan(
          gap - 1e-6,
        );
      }
    }
  });

  it('stands every building level on its footing', () => {
    for (const lot of lots) {
      const heights = dense(lot.building.outline, 1).map((point) => groundHeight(point.x, point.z));
      expect(Math.max(...heights) - Math.min(...heights), lot.id).toBeLessThanOrEqual(
        FOOTING_SPREAD_METERS + 0.05,
      );
      expect(lot.building.y, lot.id).toBeLessThanOrEqual(Math.min(...heights) + 0.05);
    }
  });

  it('keeps clear of what Town already holds', () => {
    const town: GroundSpot[][] = [
      ...TOWN_BUILDINGS.map((building) => footprintCorners(building, 1)),
      disc(placeOf(0).x, placeOf(0).z, SQUARE_RADIUS_METERS),
      ...LAMP_POSES.map((pose) => disc(pose.x, pose.z, 0.4)),
      ...BENCH_POSES.map((pose) => disc(pose.x, pose.z, 1)),
      ...Object.values(TOWN_CHARACTER_POSES).map((pose) => disc(pose.x, pose.z, 1)),
      disc(TOWN_PARKING.x, TOWN_PARKING.z, 3),
      disc(TOWN_SPAWN.x, TOWN_SPAWN.z, 1),
      ...HERDS.filter((herd) => herd.area === 0).map((herd) => {
        const home = homeOf(herd);
        return disc(home.x, home.z, herd.radius);
      }),
      ...lampPosts().map((lamp) => disc(lamp.x, lamp.z, 0.3)),
    ];
    for (const piece of pieces) {
      for (const outline of town) {
        expect(outlineGap(piece.outline, outline), piece.model).toBeGreaterThan(0);
      }
    }
  });

  it('stands its props clear of the fences along the roads', () => {
    const panels = roadFencePanels();
    for (const piece of pieces) {
      for (const panel of panels) {
        if (Math.hypot(panel.x - piece.x, panel.z - piece.z) > 20) continue;
        const forward = forwardOf(panel.heading);
        const end = {
          x: panel.x + forward.x * panel.length,
          z: panel.z + forward.z * panel.length,
        };
        const line = [{ x: panel.x, z: panel.z }, end, { x: end.x + 0.01, z: end.z }];
        expect(outlineGap(piece.outline, line), piece.model).toBeGreaterThan(0);
      }
    }
  });

  it('gives the maps every building it places', () => {
    const footprints = buildingFootprints();
    expect(footprints.length).toBe(TOWN_BUILDINGS.length + lots.length);
    expect(roadsideFootprints().length).toBe(lots.length);
  });
});

describe('the yards of the lots', () => {
  it('report every building as taken', () => {
    for (const lot of lots) {
      expect(clearOfLots(lot.building.x, lot.building.z, 0.5), lot.id).toBe(false);
    }
  });

  it('keep the scattered trees and rocks out', () => {
    const chunks = new Set<string>();
    for (const lot of lots) {
      if (lot.settlement.startsWith('town-')) continue;
      chunks.add(
        `${Math.floor(lot.building.x / CHUNK_METERS)}:${Math.floor(lot.building.z / CHUNK_METERS)}`,
      );
    }
    const buildings = lots.map((lot) => lot.building);
    for (const key of [...chunks].slice(0, 12)) {
      const [column = 0, row = 0] = key.split(':').map(Number);
      const scatter = scatterChunk(column, row, groundHeight);
      for (const kind of SCATTER_KINDS) {
        const props = scatter[kind];
        for (let at = 0; at < props.length; at += SCATTER_STRIDE) {
          const x = props[at] ?? 0;
          const z = props[at + 2] ?? 0;
          for (const building of buildings) {
            if (Math.abs(building.x - x) > 20 || Math.abs(building.z - z) > 20) continue;
            expect(insideConvex(building.outline, x, z), `${kind} in ${building.model}`).toBe(
              false,
            );
          }
        }
      }
    }
  });
});

describe('the levels of detail of the lots', () => {
  const medium = QUALITY_PRESETS.medium;

  it('draw buildings farther than small props, nothing past the loaded land', () => {
    const building = lotLevelBounds('building', medium, 3);
    const prop = lotLevelBounds('prop', medium, 2);
    expect(building).toEqual([...building].sort((a, b) => a - b));
    expect(building.at(-1)).toBe(medium.loadRadius);
    expect(prop.at(-1) ?? 0).toBeLessThan(building.at(-1) ?? 0);
    expect(lotLevelAt(1, building)).toBe(0);
    expect(lotLevelAt((building[0] ?? 0) + 1, building)).toBe(1);
    expect(lotLevelAt(medium.loadRadius + 1, building)).toBe(-1);
  });

  it('lets a model with fewer levels reach as far with its coarsest one', () => {
    expect(lotLevelBounds('building', medium, 2).at(-1)).toBe(medium.loadRadius);
    expect(lotLevelBounds('vehicle', medium, 1)).toHaveLength(1);
  });

  it('casts shadows from the near levels only', () => {
    expect(lotLevelCasts('building', 1)).toBe(true);
    expect(lotLevelCasts('building', 2)).toBe(false);
    expect(lotLevelCasts('prop', 1)).toBe(false);
  });

  it('draws the copies in view and the ones close enough to shade it', () => {
    // Looking along +Z with a 60 degree vertical field of view on a 16:9 screen.
    const view = lotViewOf(0, 0, 0, 1, 60, 16 / 9);
    expect(view.halfAngle).toBeGreaterThan(Math.PI / 6);
    expect(view.halfAngle).toBeLessThan(Math.PI / 2);
    expect(lotInView(view, 0, 100, 1)).toBe(true);
    expect(lotInView(view, 0, -100, 1)).toBe(false);
    expect(lotInView(view, 100, 0, 1)).toBe(false);
    // Behind the camera but near: its shadow can fall into the view.
    expect(lotInView(view, 0, -LOT_NEAR_METERS + 1, 0)).toBe(true);
    // Just past the edge of the view, inside the margin.
    const edge = view.halfAngle + LOT_VIEW_MARGIN_RADIANS / 2;
    expect(lotInView(view, 100 * Math.sin(edge), 100 * Math.cos(edge), 0)).toBe(true);
    // A wide model whose center lies outside the view but whose side reaches into it.
    const outside = view.halfAngle + LOT_VIEW_MARGIN_RADIANS + 0.05;
    expect(lotInView(view, 50 * Math.sin(outside), 50 * Math.cos(outside), 0)).toBe(false);
    expect(lotInView(view, 50 * Math.sin(outside), 50 * Math.cos(outside), 6)).toBe(true);
  });

  it('sees everything around a camera looking straight down, and measures turns', () => {
    const down = lotViewOf(0, 0, 0, 0, 60, 1);
    expect(lotInView(down, 0, -300, 0)).toBe(true);
    const north = lotViewOf(0, 0, 0, -1, 60, 1);
    const east = lotViewOf(0, 0, 1, 0, 60, 1);
    expect(lotViewTurn(north, north)).toBeCloseTo(0);
    expect(lotViewTurn(north, east)).toBeCloseTo(Math.PI / 2);
    expect(lotViewTurn(north, down)).toBe(Math.PI);
    expect(LOT_REFRESH_RADIANS).toBeLessThan(LOT_VIEW_MARGIN_RADIANS);
  });
});

const shipped = LOT_MODELS.every((model) => modelSlotOf(model).available);

describe.skipIf(!shipped)('the lots against the shipped models', () => {
  const geometries = new Map<string, SolidGeometry>();

  beforeAll(async () => {
    for (const model of LOT_MODELS) {
      const file = readFileSync(path.join(PUBLIC, modelSlotOf(model).path));
      geometries.set(model, await glbGeometry(file));
    }
  });

  it('measure each model as the files are', () => {
    // Trees are measured at the trunk, and lamps at the plinth: their tops reach farther.
    const byOutline = new Set(['tree-broadleaf', 'tree-conifer', 'tree-palm', 'lamp-post']);
    for (const model of LOT_MODELS) {
      if (byOutline.has(model)) continue;
      const positions = geometries.get(model)?.positions ?? new Float32Array();
      const bounds = drawnBounds(positions, { x: 0, y: 0, z: 0, heading: 0, sx: 1, sy: 1, sz: 1 });
      const box = LOT_MODEL_BOXES[model];
      expect(box.minX, model).toBeCloseTo(bounds.minX, 1);
      expect(box.maxX, model).toBeCloseTo(bounds.maxX, 1);
      expect(box.minZ, model).toBeCloseTo(bounds.minZ, 1);
      expect(box.maxZ, model).toBeCloseTo(bounds.maxZ, 1);
    }
  });

  it('give every collider a place inside what is drawn for it', () => {
    // Measured in the frame of each copy, so a turned copy's box is not compared with the box
    // around its turned triangles; every copy is placed by the same rule (`placeSolid`).
    for (const model of LOT_MODELS) {
      const geometry = geometries.get(model);
      const first = pieces.find((piece) => piece.model === model);
      if (geometry === undefined || first === undefined) continue;
      const copy = { ...first, x: 0, y: 0, z: 0, heading: 0 };
      const drawn = drawnBounds(geometry.positions, {
        x: 0,
        y: 0,
        z: 0,
        heading: 0,
        sx: copy.scale,
        sy: copy.scale,
        sz: copy.scale,
      });
      for (const placed of lotPieceSolids(model, [copy], geometry, () => geometry)) {
        // The walk's stair wedges and the vehicle's ramps lie on the ground before a step or a
        // slab, past its drawn edge by design (`terraces.ts`): they are not things to see.
        if (placed.key.includes(':stair:') || placed.key.includes(':ramp:')) continue;
        // A building's terraces are measured on a grid of `cell` meters, so their boxes may
        // pass its drawing by a cell; a wall stands to the top of the band its roof reaches, a
        // little over the ridge (`terraces.ts`, as in Town).
        const terrace = placed.key.includes(':wall:') || placed.key.includes(':floor:');
        const tolerance = AUDIT_TOLERANCE_METERS + (terrace ? TERRACE_CELL_METERS : 0);
        const sides = (uncoveredSides(placed.solid, drawn, tolerance) ?? '')
          .split(', ')
          .filter((side) => side !== '' && !(terrace && side.startsWith('+y')));
        expect(sides, placed.key).toEqual([]);
      }
    }
  });

  it('collide with every building, parked car, fence, lamp, and tree', () => {
    for (const model of [
      'house-1',
      'ambient-car-2',
      'fence',
      'lamp-post',
      'tree-broadleaf',
    ] as const) {
      const geometry = geometries.get(model);
      if (geometry === undefined) continue;
      const copies = pieces.filter((piece) => piece.model === model);
      const solids = lotPieceSolids(model, copies, geometry, () => geometry);
      const keyed = new Set(solids.map((solid) => solid.key.split(':')[2]));
      expect(keyed.size, model).toBe(copies.length);
    }
  });
});

describe('street lamps', () => {
  const town = placeOf(0);
  const fromTown = (spot: { x: number; z: number }) => Math.hypot(spot.x - town.x, spot.z - town.z);

  it('keep one style per street: the ornate lamp in Town, the road lamp on the roads out', () => {
    const ornate = [...townLampPieces(), ...pieces.filter((piece) => piece.model === 'lamp-post')];
    expect(ornate.length).toBeGreaterThan(LAMP_POSES.length);
    for (const lamp of ornate) expect(fromTown(lamp)).toBeLessThan(TOWN_RADIUS_METERS);
    for (const lamp of lampPosts()) expect(fromTown(lamp)).toBeGreaterThan(TOWN_RADIUS_METERS);
  });

  it("stand Town's lamps where its poses are, the arm reaching where each pose faces", () => {
    const lamps = townLampPieces();
    expect(lamps).toHaveLength(LAMP_POSES.length);
    for (const [index, lamp] of lamps.entries()) {
      const pose = LAMP_POSES[index];
      if (pose === undefined) throw new Error('A lamp without a pose.');
      expect([lamp.x, lamp.z]).toEqual([pose.x, pose.z]);
      // The model's +X turned by the heading (a turn about +Y) is the pose's forward.
      const arm = { x: Math.cos(lamp.heading), z: -Math.sin(lamp.heading) };
      const facing = forwardOf(pose.heading);
      expect(arm.x).toBeCloseTo(facing.x, 6);
      expect(arm.z).toBeCloseTo(facing.z, 6);
    }
    expect(ornateLampHeading(0)).toBeCloseTo(Math.atan2(-forwardOf(0).z, forwardOf(0).x), 9);
  });
});
