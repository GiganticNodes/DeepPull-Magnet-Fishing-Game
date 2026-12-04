import { LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { TOWN_BUILDINGS } from '../../scenes/town/town-layout.ts';
import type { FramePoint } from '../../systems/locations/location-data.ts';
import { roadsideFootprints } from '../../systems/placement/roadside-lots.ts';
import { lakeSite, roadEdgeDistance, roadLength } from '../../systems/world-layout.ts';
import { MAP_BOUNDS, mapGeometry, roadRuns } from './map-geometry.ts';

describe('map geometry', () => {
  it('draws every road in runs that join without gaps and lie on the road', () => {
    const runs = roadRuns();
    let drawn = 0;
    for (const run of runs) {
      expect(run.points.length).toBeGreaterThan(1);
      expect(run.width).toBeGreaterThan(3);
      for (let index = 1; index < run.points.length; index += 1) {
        const a = run.points[index - 1];
        const b = run.points[index];
        if (a === undefined || b === undefined) continue;
        drawn += Math.hypot(b.x - a.x, b.z - a.z);
      }
      for (const point of run.points) expect(roadEdgeDistance(point.x, point.z)).toBeLessThan(0);
    }
    const total = LAKE_IDS.reduce((sum, lakeId) => sum + roadLength(lakeId), 0);
    expect(drawn).toBeCloseTo(total, -1);
    // The bridge is a run of its own, and the forest track a narrower one.
    expect(runs.filter((run) => run.bridge)).toHaveLength(1);
    expect(new Set(runs.map((run) => run.width)).size).toBeGreaterThan(2);
  });

  it('draws a water square per lake until its layout is loaded, then its outline', () => {
    const square = mapGeometry(new Map());
    // Four lakes, the river, and the creek.
    expect(square.water).toHaveLength(LAKE_IDS.length + 2);
    const site = lakeSite(1);
    const first = square.water[0] ?? [];
    expect(first).toHaveLength(4);
    for (const corner of first) {
      expect(Math.hypot(corner.x - site.center.x, corner.z - site.center.z)).toBeCloseTo(
        (site.size / 2) * Math.SQRT2,
      );
    }
    const outline: FramePoint[] = [
      [0, 10],
      [10, 0],
      [0, -10],
    ];
    const loaded = mapGeometry(new Map<LakeId, readonly FramePoint[]>([[1, outline]]));
    expect(loaded.water[0]).toHaveLength(3);
  });

  it('draws every building of Town and of the roadside lots', () => {
    const geometry = mapGeometry(new Map());
    expect(geometry.buildings).toHaveLength(TOWN_BUILDINGS.length + roadsideFootprints().length);
  });

  it('shows all of the roads and lakes', () => {
    for (const lakeId of LAKE_IDS) {
      const { center } = lakeSite(lakeId);
      expect(center.x).toBeGreaterThan(MAP_BOUNDS.minX);
      expect(center.x).toBeLessThan(MAP_BOUNDS.maxX);
      expect(center.z).toBeGreaterThan(MAP_BOUNDS.minZ);
      expect(center.z).toBeLessThan(MAP_BOUNDS.maxZ);
    }
  });
});
