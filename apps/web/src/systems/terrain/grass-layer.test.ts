import { describe, expect, it } from 'vitest';

import { roadsideLots } from '../placement/roadside-lots.ts';
import { FRAME_BUDGET } from '../../screens/debug/world-counters.ts';
import { areaAt, nearChannel, pointAlong, roadEdgeDistance } from '../world-layout.ts';
import { CHUNK_METERS } from './chunks.ts';
import {
  CLUMP_STRIDE,
  EDGE_DENSITY,
  FULL_SHARE,
  GRASS_BLADES,
  GRASS_BLADE_TRIANGLES,
  GRASS_CLUMP_TRIANGLES,
  GRASS_PRESETS,
  GRASS_TILE_METERS,
  ROAD_KEEP,
  chunkGround,
  chunkOfTile,
  clumpGeometry,
  drawnCount,
  grassCover,
  grassShare,
  pavingDistance,
  planDrawCounts,
  tileClumps,
  tilesWithin,
  type GroundSample,
} from './grass-layer.ts';
import { buildTerrainChunk } from './terrain-chunk.ts';

const FLAT: GroundSample = { height: 2, slope: 0.02, soil: 0 };

/** A point of open land: no road, area, channel, or lot within reach. */
function openLand(): { x: number; z: number } {
  for (let x = -1500; x < 1500; x += 37) {
    for (let z = -1500; z < 1500; z += 41) {
      if (
        areaAt(x, z) === undefined &&
        roadEdgeDistance(x, z) === Infinity &&
        !nearChannel(x, z, 20) &&
        pavingDistance(x, z) >= 0.6
      ) {
        return { x, z };
      }
    }
  }
  throw new Error('No open land found.');
}

describe('grass presets', () => {
  it('draws no blades on low and scales up with the preset', () => {
    expect(GRASS_PRESETS.low.radius).toBe(0);
    expect(GRASS_PRESETS.low.maxClumps).toBe(0);
    expect(GRASS_PRESETS.medium.radius).toBeLessThan(GRASS_PRESETS.high.radius);
    expect(GRASS_PRESETS.medium.density).toBeLessThan(GRASS_PRESETS.high.density);
  });

  it('keeps the layer within a small share of the triangle budgets', () => {
    expect(GRASS_CLUMP_TRIANGLES).toBe(GRASS_BLADES * GRASS_BLADE_TRIANGLES);
    expect(GRASS_PRESETS.medium.maxClumps * GRASS_CLUMP_TRIANGLES).toBeLessThanOrEqual(
      FRAME_BUDGET.triangles * 0.12,
    );
    expect(GRASS_PRESETS.high.maxClumps * GRASS_CLUMP_TRIANGLES).toBeLessThanOrEqual(
      1_500_000 * 0.12,
    );
  });
});

describe('grass density falloff', () => {
  it('is full near the camera, thins toward the edge, and stops at the radius', () => {
    const radius = 30;
    expect(grassShare(0, radius)).toBe(1);
    expect(grassShare(radius * FULL_SHARE, radius)).toBe(1);
    expect(grassShare(radius * 0.99, radius)).toBeCloseTo(EDGE_DENSITY, 2);
    expect(grassShare(radius, radius)).toBe(0);
    expect(grassShare(5, 0)).toBe(0);
    let last = 1;
    for (let d = 0; d < radius; d += 1) {
      const share = grassShare(d, radius);
      expect(share).toBeLessThanOrEqual(last + 1e-12);
      last = share;
    }
  });

  it('draws the clumps of a tile by rank, and caps the frame nearest first', () => {
    const clumps = new Float32Array([
      0, 0, 0, 0, 1, 1, 0.1, 0, 0, 0, 0, 1, 1, 0.5, 0, 0, 0, 0, 1, 1, 0.9,
    ]);
    expect(drawnCount(clumps, 0)).toBe(0);
    expect(drawnCount(clumps, 0.6)).toBe(2);
    expect(drawnCount(clumps, 1)).toBe(3);
    const counts = planDrawCounts(
      [
        { distance: 0, clumps },
        { distance: 1, clumps },
      ],
      { radius: 30, density: 1, maxClumps: 4 },
    );
    expect(counts).toEqual([3, 1]);
  });

  it('lists the tiles within the radius nearest first', () => {
    const tiles = tilesWithin(5, 5, 40);
    expect(tiles[0]).toMatchObject({ column: 0, row: 0, distance: 0 });
    for (let index = 1; index < tiles.length; index += 1) {
      expect(tiles[index]?.distance ?? 0).toBeGreaterThanOrEqual(tiles[index - 1]?.distance ?? 0);
      expect(tiles[index]?.distance ?? Infinity).toBeLessThan(40);
    }
    expect(tilesWithin(5, 5, 0)).toEqual([]);
  });

  it('nests tiles inside terrain chunks', () => {
    expect(CHUNK_METERS % GRASS_TILE_METERS).toBe(0);
    const perChunk = CHUNK_METERS / GRASS_TILE_METERS;
    expect(chunkOfTile(perChunk - 1, -1)).toEqual({ column: 0, row: -1 });
    expect(chunkOfTile(perChunk, 0)).toEqual({ column: 1, row: 0 });
  });
});

describe('grass cover', () => {
  it('grows on open flat land', () => {
    const { x, z } = openLand();
    expect(grassCover(x, z, FLAT)).toBeGreaterThan(0.9);
  });

  it('is flattened under roads and short toward the road edge', () => {
    const road = pointAlong(1, 380);
    expect(grassCover(road.x, road.z, FLAT)).toBe(0);
    // Walk out of the road across it until past the keep.
    const side = { x: Math.cos(road.heading), z: -Math.sin(road.heading) };
    let previous = 0;
    for (let step = 0; step < 40; step += 1) {
      const x = road.x + side.x * step * 0.25;
      const z = road.z + side.z * step * 0.25;
      const edge = roadEdgeDistance(x, z);
      const cover = grassCover(x, z, FLAT);
      if (edge <= ROAD_KEEP[0]) expect(cover).toBe(0);
      if (edge > 0 && edge < 5 && areaAt(x, z) === undefined && pavingDistance(x, z) >= 0.6) {
        expect(cover).toBeGreaterThanOrEqual(previous - 1e-9);
        previous = cover;
      }
    }
  });

  it('never grows in Town, in the channels, on lot paving, or on buildings', () => {
    expect(grassCover(0, 0, FLAT)).toBe(0);
    expect(grassCover(30, -40, FLAT)).toBe(0);
    const lot = roadsideLots().find((each) => each.paving.length > 0);
    expect(lot).toBeDefined();
    const strip = lot?.paving[0];
    if (strip !== undefined) expect(grassCover(strip.x, strip.z, FLAT)).toBe(0);
    const outline = lot?.building.outline ?? [];
    const middle = {
      x: outline.reduce((sum, point) => sum + point.x, 0) / Math.max(1, outline.length),
      z: outline.reduce((sum, point) => sum + point.z, 0) / Math.max(1, outline.length),
    };
    expect(grassCover(middle.x, middle.z, FLAT)).toBe(0);
  });

  it('leaves the water, the banks, and bare steep ground without blades', () => {
    const { x, z } = openLand();
    expect(grassCover(x, z, { ...FLAT, height: -1 })).toBe(0);
    expect(grassCover(x, z, { ...FLAT, soil: 1 })).toBe(0);
    expect(grassCover(x, z, { ...FLAT, slope: 0.5 })).toBe(0);
    expect(grassCover(x, z, { ...FLAT, slope: 0.3 })).toBeLessThan(grassCover(x, z, FLAT));
  });
});

describe('grass tiles', () => {
  it('places the same clumps every time, sorted by rank, standing on the drawn ground', () => {
    const { x, z } = openLand();
    const column = Math.floor(x / GRASS_TILE_METERS);
    const row = Math.floor(z / GRASS_TILE_METERS);
    const chunkCoord = chunkOfTile(column, row);
    const chunk = buildTerrainChunk(chunkCoord.column, chunkCoord.row);
    const ground = (px: number, pz: number) => chunkGround(chunk, px, pz);
    const clumps = tileClumps(column, row, 4, ground);
    expect(tileClumps(column, row, 4, ground)).toEqual(clumps);
    const count = clumps.length / CLUMP_STRIDE;
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(4 * GRASS_TILE_METERS ** 2 * 1.1);
    for (let index = 0; index < count; index += 1) {
      const at = index * CLUMP_STRIDE;
      if (index > 0) expect(clumps[at + 6] ?? 0).toBeGreaterThanOrEqual(clumps[at - 1] ?? 0);
      const cx = clumps[at] ?? 0;
      const cz = clumps[at + 2] ?? 0;
      expect(cx).toBeGreaterThanOrEqual(column * GRASS_TILE_METERS);
      expect(cx).toBeLessThan((column + 1) * GRASS_TILE_METERS);
      expect(clumps[at + 1]).toBeCloseTo(ground(cx, cz).height, 4);
    }
  });

  it('reads the tint and soil of the chunk under a point', () => {
    const chunk = buildTerrainChunk(3, -2);
    const sample = chunkGround(chunk, chunk.originX + 10.3, chunk.originZ + 77.9);
    for (const channel of sample.tint) {
      expect(channel).toBeGreaterThan(0);
      expect(channel).toBeLessThan(1);
    }
    expect(sample.soil).toBeGreaterThanOrEqual(0);
    expect(sample.slope).toBeGreaterThanOrEqual(0);
  });
});

describe('clump geometry', () => {
  it('is five tapering blades of three triangles each, rising from the ground', () => {
    const clump = clumpGeometry();
    expect(clump.indices.length / 3).toBe(GRASS_CLUMP_TRIANGLES);
    expect(clump.positions.length / 3).toBe(GRASS_BLADES * 5);
    expect(clump.colors.length).toBe(GRASS_BLADES * 5 * 4);
    for (let vertex = 0; vertex < clump.positions.length / 3; vertex += 1) {
      expect(clump.positions[vertex * 3 + 1] ?? -1).toBeGreaterThanOrEqual(0);
      expect(clump.normals[vertex * 3 + 1] ?? 0).toBeGreaterThan(0.6);
    }
  });
});
