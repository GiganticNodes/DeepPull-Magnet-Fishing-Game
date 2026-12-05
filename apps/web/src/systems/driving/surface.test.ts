import { LAKE_IDS, NARROW_ROAD_METERS, WIDE_ROAD_METERS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { areaAt, nearestRoad, placeOf, roadEdgeDistance, roadOf } from '../world-layout.ts';
import { SURFACE_GRIP } from './powertrain.ts';
import { ROAD_SHOULDER_METERS, surfaceAt, surfaceGripAt } from './surface.ts';

const PAVED = (WIDE_ROAD_METERS + NARROW_ROAD_METERS) / 2;

/** Road points between the places, with the way across the road at each. */
function roadPoints() {
  return LAKE_IDS.flatMap((lakeId) => {
    const road = roadOf(lakeId);
    return road.slice(1, -1).flatMap((point, index) => {
      const next = road[index + 2];
      if (next === undefined || areaAt(point.x, point.z) !== undefined) return [];
      const length = Math.hypot(next.x - point.x, next.z - point.z);
      if (length === 0) return [];
      // To the right of the road's direction.
      const across = { x: -(next.z - point.z) / length, z: (next.x - point.x) / length };
      return [{ point, across }];
    });
  });
}

describe('the ground under a vehicle', () => {
  it('is asphalt in Town', () => {
    const town = placeOf(0);
    expect(surfaceAt(town.x, town.z)).toBe('asphalt');
  });

  it('is asphalt on the wide roads and gravel on the narrow tracks, shoulder included', () => {
    const points = roadPoints();
    const wide = points.filter(({ point }) => point.width > PAVED + 0.5);
    const narrow = points.filter(({ point }) => point.width < PAVED - 0.5);
    expect(wide.length).toBeGreaterThan(20);
    expect(narrow.length).toBeGreaterThan(20);
    for (const { point, across } of wide.slice(0, 40)) {
      expect(surfaceAt(point.x, point.z)).toBe('asphalt');
      const shoulder = point.width / 2 + ROAD_SHOULDER_METERS * 0.8;
      const x = point.x + across.x * shoulder;
      const z = point.z + across.z * shoulder;
      // Unless another road passes there, the shoulder still counts as the road.
      if (nearestRoad(x, z).width > PAVED) expect(surfaceAt(x, z)).toBe('asphalt');
    }
    for (const { point } of narrow.slice(0, 40)) {
      expect(surfaceAt(point.x, point.z)).toBe('gravel');
    }
  });

  it('is grass off the roads between the places, gravel in a lake area', () => {
    let grass = 0;
    for (const { point, across } of roadPoints().slice(0, 200)) {
      const x = point.x + across.x * (point.width / 2 + 20);
      const z = point.z + across.z * (point.width / 2 + 20);
      if (areaAt(x, z) !== undefined || roadEdgeDistance(x, z) <= ROAD_SHOULDER_METERS) continue;
      expect(surfaceAt(x, z)).toBe('grass');
      grass += 1;
    }
    expect(grass).toBeGreaterThan(50);
    for (const lakeId of LAKE_IDS) {
      const lake = placeOf(lakeId);
      // A little off the middle of the area, away from its road.
      const x = lake.x + 8;
      const z = lake.z + 8;
      if (roadEdgeDistance(x, z) > ROAD_SHOULDER_METERS) expect(surfaceAt(x, z)).toBe('gravel');
    }
  });

  it('hands over the grip of each kind of ground', () => {
    const town = placeOf(0);
    expect(surfaceGripAt(town.x, town.z)).toBe(SURFACE_GRIP.asphalt);
    expect(SURFACE_GRIP.grass.topShare).toBeLessThan(SURFACE_GRIP.gravel.topShare);
    expect(SURFACE_GRIP.grass.rolling).toBeGreaterThan(SURFACE_GRIP.asphalt.rolling);
  });

  it('reports the nearest road width with its edge distance', () => {
    const [first] = roadPoints();
    if (first === undefined) throw new Error('No road points.');
    const road = nearestRoad(first.point.x, first.point.z);
    expect(road.edge).toBeLessThanOrEqual(0);
    expect(road.width).toBeGreaterThan(NARROW_ROAD_METERS - 0.5);
    expect(nearestRoad(1e6, 1e6)).toEqual({ edge: Infinity, width: 0 });
  });
});
