import { LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { roadsideLots, type LotPaving } from '../placement/roadside-lots.ts';
import {
  NARROW_ROAD_METERS,
  areaAt,
  areaRadius,
  bridgeOf,
  pointAlong,
  roadEdgeDistance,
  roadLength,
  roadOf,
} from '../world-layout.ts';
import {
  BLADE_GAP,
  CLUMP_STRIDE,
  EDGE_MIN_STRETCH,
  GRASS_PRESETS,
  GRASS_TILE_METERS,
  MIN_CLUMP_SCALE,
  ROAD_KEEP,
  clumpReach,
  clumpSpan1,
  fittedScale,
  maxClumpReach,
  ribbonDistance,
  tileClumps,
  type GroundSample,
} from './grass-layer.ts';
import { apronCut, buildApronMesh, mergeRoadMeshes } from './road-apron.ts';
import { ROAD_SHOULDERS, buildRoadMesh, type RoadGap } from './road-mesh.ts';

/**
 * The grass blades keep off the drawn roads: no clump root, and no blade tip however far the
 * shader may bend it (`clumpReach`), lies on a road's asphalt, its gravel shoulder or verge, an
 * apron, or a lot's paving. Checked against the triangles the game draws, at the densest preset,
 * on straight stretches, bends, the junction mouths at Town's edge, and the lots' driveways.
 */

const FLAT: GroundSample = { height: 2, slope: 0.02, soil: 0 };
/** Wider than half of any drawn road: the widest road, its shoulder, and a margin. */
const WIDEST_HALF = 6;
const DENSITY = GRASS_PRESETS.high.density;

interface Triangle {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly cx: number;
  readonly cz: number;
}

const GRID_METERS = 8;

/** The drawn road surface in both states of the scene (Bridge Creek away and mounted). */
function drawnTriangles(): Map<string, Triangle[]> {
  const span = bridgeOf(1);
  const states: RoadGap[][] = [[]];
  if (span !== undefined) states.push([{ lakeId: 1, start: span.start, end: span.end }]);
  const grid = new Map<string, Triangle[]>();
  for (const gaps of states) {
    const cut = apronCut(gaps);
    const mesh = mergeRoadMeshes(buildRoadMesh(LAKE_IDS, cut.gaps), buildApronMesh(cut.aprons));
    const p = mesh.positions;
    for (let at = 0; at < p.length; at += 9) {
      const triangle = {
        ax: p[at] ?? 0,
        az: p[at + 2] ?? 0,
        bx: p[at + 3] ?? 0,
        bz: p[at + 5] ?? 0,
        cx: p[at + 6] ?? 0,
        cz: p[at + 8] ?? 0,
      };
      const minC = Math.floor(Math.min(triangle.ax, triangle.bx, triangle.cx) / GRID_METERS);
      const maxC = Math.floor(Math.max(triangle.ax, triangle.bx, triangle.cx) / GRID_METERS);
      const minR = Math.floor(Math.min(triangle.az, triangle.bz, triangle.cz) / GRID_METERS);
      const maxR = Math.floor(Math.max(triangle.az, triangle.bz, triangle.cz) / GRID_METERS);
      for (let column = minC; column <= maxC; column += 1) {
        for (let row = minR; row <= maxR; row += 1) {
          const key = `${column}:${row}`;
          const list = grid.get(key);
          if (list === undefined) grid.set(key, [triangle]);
          else list.push(triangle);
        }
      }
    }
  }
  return grid;
}

function segmentDistance(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const length = dx * dx + dz * dz;
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / length));
  return Math.hypot(ax + dx * t - x, az + dz * t - z);
}

/** Distance on the ground from a point to a triangle: 0 inside it. */
function triangleDistance(x: number, z: number, t: Triangle): number {
  const d1 = (x - t.bx) * (t.az - t.bz) - (t.ax - t.bx) * (z - t.bz);
  const d2 = (x - t.cx) * (t.bz - t.cz) - (t.bx - t.cx) * (z - t.cz);
  const d3 = (x - t.ax) * (t.cz - t.az) - (t.cx - t.ax) * (z - t.az);
  const negative = d1 < 0 || d2 < 0 || d3 < 0;
  const positive = d1 > 0 || d2 > 0 || d3 > 0;
  if (!(negative && positive)) return 0;
  return Math.min(
    segmentDistance(x, z, t.ax, t.az, t.bx, t.bz),
    segmentDistance(x, z, t.bx, t.bz, t.cx, t.cz),
    segmentDistance(x, z, t.cx, t.cz, t.ax, t.az),
  );
}

/** Distance from a point to the nearest drawn road triangle, looked for within `reach`. */
function drawnDistance(grid: Map<string, Triangle[]>, x: number, z: number, reach: number): number {
  let nearest = Infinity;
  for (
    let column = Math.floor((x - reach) / GRID_METERS);
    column <= Math.floor((x + reach) / GRID_METERS);
    column += 1
  ) {
    for (
      let row = Math.floor((z - reach) / GRID_METERS);
      row <= Math.floor((z + reach) / GRID_METERS);
      row += 1
    ) {
      for (const triangle of grid.get(`${column}:${row}`) ?? []) {
        nearest = Math.min(nearest, triangleDistance(x, z, triangle));
        if (nearest === 0) return 0;
      }
    }
  }
  return nearest;
}

/** Distance from a point to a paving strip as drawn (a rectangle): 0 on it. */
function stripDistance(strip: LotPaving, x: number, z: number): number {
  const forwardX = Math.sin(strip.heading);
  const forwardZ = Math.cos(strip.heading);
  const dx = x - strip.x;
  const dz = z - strip.z;
  const along = Math.abs(dx * forwardX + dz * forwardZ) - strip.length / 2;
  const across = Math.abs(dx * forwardZ - dz * forwardX) - strip.width / 2;
  return Math.hypot(Math.max(along, 0), Math.max(across, 0));
}

interface Clump {
  readonly x: number;
  readonly z: number;
  readonly scale: number;
  readonly height: number;
}

function clumpsOfTile(column: number, row: number): Clump[] {
  const data = tileClumps(column, row, DENSITY, () => FLAT);
  const clumps: Clump[] = [];
  for (let at = 0; at < data.length; at += CLUMP_STRIDE) {
    clumps.push({
      x: data[at] ?? 0,
      z: data[at + 2] ?? 0,
      scale: data[at + 4] ?? 0,
      height: data[at + 5] ?? 0,
    });
  }
  return clumps;
}

const tileCache = new Map<string, Clump[]>();

/** The clumps of every tile within `reach` of a point. */
function clumpsNear(x: number, z: number, reach: number): Clump[] {
  const found: Clump[] = [];
  for (
    let column = Math.floor((x - reach) / GRASS_TILE_METERS);
    column <= Math.floor((x + reach) / GRASS_TILE_METERS);
    column += 1
  ) {
    for (
      let row = Math.floor((z - reach) / GRASS_TILE_METERS);
      row <= Math.floor((z + reach) / GRASS_TILE_METERS);
      row += 1
    ) {
      const key = `${column}:${row}`;
      let clumps = tileCache.get(key);
      if (clumps === undefined) {
        clumps = clumpsOfTile(column, row);
        tileCache.set(key, clumps);
      }
      found.push(...clumps);
    }
  }
  return found;
}

/** The grass tiles within `reach` of any point of any road, each once. */
function roadTiles(reach: number): { column: number; row: number }[] {
  const seen = new Map<string, { column: number; row: number }>();
  for (const lakeId of LAKE_IDS) {
    for (let meters = 0; meters <= roadLength(lakeId); meters += 4) {
      const { x, z } = pointAlong(lakeId, meters);
      for (
        let column = Math.floor((x - reach) / GRASS_TILE_METERS);
        column <= Math.floor((x + reach) / GRASS_TILE_METERS);
        column += 1
      ) {
        for (
          let row = Math.floor((z - reach) / GRASS_TILE_METERS);
          row <= Math.floor((z + reach) / GRASS_TILE_METERS);
          row += 1
        ) {
          seen.set(`${column}:${row}`, { column, row });
        }
      }
    }
  }
  return [...seen.values()];
}

/** A clump near a road with its distance to the drawn road surface. */
interface RoadsideClump extends Clump {
  readonly room: number;
}

/** The road meters of each road where it bends most sharply, over 8 m. */
function sharpestBend(lakeId: LakeId): number {
  let best = 0;
  let bestMeters = 0;
  for (let meters = 8; meters < roadLength(lakeId) - 8; meters += 2) {
    const before = pointAlong(lakeId, meters - 4).heading;
    const after = pointAlong(lakeId, meters + 4).heading;
    const turn = Math.abs(Math.atan2(Math.sin(after - before), Math.cos(after - before)));
    if (turn > best) {
      best = turn;
      bestMeters = meters;
    }
  }
  return bestMeters;
}

describe('grass keeps off the drawn roads', () => {
  const reachMax = maxClumpReach();
  /** Clumps farther than this from the drawn road are not looked at. */
  const LOOK = reachMax + 2;
  let roadside: RoadsideClump[] | undefined;

  /**
   * Every clump of the high preset within `LOOK` of the drawn road (both scene states), with its
   * room to it. The polyline only skips clumps far from any road (the widest drawn half-width
   * is under 6 m past the center line).
   */
  function roadsideClumps(): RoadsideClump[] {
    if (roadside !== undefined) return roadside;
    const grid = drawnTriangles();
    const found: RoadsideClump[] = [];
    for (const { column, row } of roadTiles(WIDEST_HALF + LOOK)) {
      for (const clump of clumpsOfTile(column, row)) {
        if (roadEdgeDistance(clump.x, clump.z) > WIDEST_HALF + LOOK) continue;
        const room = drawnDistance(grid, clump.x, clump.z, LOOK);
        if (room <= LOOK) found.push({ ...clump, room });
      }
    }
    roadside = found;
    return found;
  }

  /** The least spare room (room minus reach) of the roadside clumps within 12 m of a point. */
  function worstAround(lakeId: LakeId, meters: number): { checked: number; worst: number } {
    const point = pointAlong(lakeId, meters);
    let checked = 0;
    let worst = Infinity;
    for (const clump of roadsideClumps()) {
      if (Math.abs(clump.x - point.x) > 12 || Math.abs(clump.z - point.z) > 12) continue;
      checked += 1;
      worst = Math.min(worst, clump.room - clumpReach(clump.scale, clump.height));
    }
    return { checked, worst };
  }

  it('measures the blade reach from the clump geometry and the shader bend', () => {
    // Blades lean and spread less than the clump height from the root.
    expect(clumpSpan1()).toBeGreaterThan(0.3);
    expect(clumpSpan1()).toBeLessThan(0.6);
    expect(clumpReach(1, 1)).toBeGreaterThan(clumpSpan1());
    expect(maxClumpReach()).toBeGreaterThanOrEqual(clumpReach(1.25, 1.25));
    // Room for the whole reach: the clump keeps its size; too little: none.
    expect(fittedScale(1, 1, clumpReach(1, 1) + BLADE_GAP)).toBe(1);
    expect(fittedScale(1, 1, clumpReach(0.6, 1) + BLADE_GAP)).toBeCloseTo(0.6, 6);
    expect(fittedScale(1, 1, clumpReach(MIN_CLUMP_SCALE * 0.9, 1) + BLADE_GAP)).toBe(0);
  });

  it('measures the room from the outer edge of the shoulder or verge', () => {
    for (const lakeId of LAKE_IDS) {
      const road = roadOf(lakeId);
      const index = Math.floor(road.length / 2);
      const a = road[index];
      const b = road[index + 1];
      if (a === undefined || b === undefined) continue;
      const point = pointAlong(lakeId, (a.meters + b.meters) / 2);
      const width = (a.width + b.width) / 2;
      const shoulder =
        width <= NARROW_ROAD_METERS + 1e-6 ? ROAD_SHOULDERS.track : ROAD_SHOULDERS.asphalt;
      const outer = width / 2 + shoulder;
      // Beside the road, square to it: 0.5 m past the drawn shoulder, then on it.
      const sideX = Math.cos(point.heading);
      const sideZ = -Math.sin(point.heading);
      const past = ribbonDistance(point.x + sideX * (outer + 0.5), point.z + sideZ * (outer + 0.5));
      expect(past).toBeGreaterThan(0.45);
      expect(past).toBeLessThanOrEqual(0.5 + 1e-6);
      const on = ribbonDistance(point.x + sideX * (outer - 0.3), point.z + sideZ * (outer - 0.3));
      expect(on).toBeLessThan(0);
    }
  });

  it('keeps every blade root and tip off the asphalt, shoulders, verges, and aprons', () => {
    const clumps = roadsideClumps();
    let worst = Infinity;
    for (const clump of clumps) {
      worst = Math.min(worst, clump.room - clumpReach(clump.scale, clump.height));
    }
    expect(clumps.length).toBeGreaterThan(5_000);
    expect(worst).toBeGreaterThanOrEqual(0);
  }, 120_000);

  it('holds on the sharpest bend of every road and at the junction mouths by Town', () => {
    const town = areaRadius(0);
    for (const lakeId of LAKE_IDS) {
      const bend = worstAround(lakeId, sharpestBend(lakeId));
      expect(bend.checked).toBeGreaterThan(0);
      expect(bend.worst).toBeGreaterThanOrEqual(0);
      // The first meters of each road out of Town, where the roads leave the junction.
      let mouth = 0;
      while (mouth < roadLength(lakeId)) {
        const point = pointAlong(lakeId, mouth);
        if (areaAt(point.x, point.z) !== 0 && Math.hypot(point.x, point.z) > town) break;
        mouth += 2;
      }
      for (let meters = mouth; meters < mouth + 40; meters += 4) {
        expect(worstAround(lakeId, meters).worst).toBeGreaterThanOrEqual(0);
      }
    }
  }, 120_000);

  it('keeps every blade off the lots driveways, paths, forecourts, and farmyards', () => {
    let checked = 0;
    for (const lot of roadsideLots()) {
      for (const strip of lot.paving) {
        const span = Math.hypot(strip.width, strip.length) / 2 + reachMax + 1;
        for (const clump of clumpsNear(strip.x, strip.z, span)) {
          if (Math.hypot(clump.x - strip.x, clump.z - strip.z) > span) continue;
          const room = stripDistance(strip, clump.x, clump.z);
          if (room > reachMax + 1) continue;
          checked += 1;
          expect(room).toBeGreaterThanOrEqual(clumpReach(clump.scale, clump.height));
        }
      }
    }
    expect(checked).toBeGreaterThan(1_000);
  }, 60_000);

  it('thins out toward the verge instead of ending in a wall', () => {
    // Mean size of the clumps by their room to the drawn road, over every road.
    const bands = [
      [0, 0.6],
      [0.6, 1.2],
      [LOOK - 1, LOOK],
    ] as const;
    const sums = bands.map(() => ({ count: 0, size: 0 }));
    for (const clump of roadsideClumps()) {
      // Near the verge the clumps get fewer, never flattened into rosettes.
      if (clump.room < ROAD_KEEP[1] - 0.05) {
        expect(clump.height).toBeGreaterThanOrEqual(EDGE_MIN_STRETCH - 1e-6);
      }
      for (const [index, [low, high]] of bands.entries()) {
        const sum = sums[index];
        if (sum === undefined || clump.room < low || clump.room >= high) continue;
        sum.count += 1;
        sum.size += clump.scale * clump.height;
      }
    }
    const [edge, near, open] = sums.map((sum) => (sum.count > 0 ? sum.size / sum.count : 0));
    // Some grass grows right up to the verge, smaller there and growing with the room.
    expect(sums[0]?.count ?? 0).toBeGreaterThan(0);
    expect(edge ?? 0).toBeLessThan(near ?? 0);
    expect(near ?? 0).toBeLessThan(open ?? 0);
  }, 120_000);
});
