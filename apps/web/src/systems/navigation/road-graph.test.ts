import { LAKE_IDS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { lakeSite, placeOf, roadEdgeDistance, roadLength } from '../world-layout.ts';
import {
  OFF_ROAD_FACTOR,
  buildRoadGraph,
  createSnap,
  findRoute,
  snapToGraph,
  worldRoadGraph,
  type Route,
} from './road-graph.ts';

/** A plus shaped network: four arms of 100 m that meet at the origin. */
const CROSS = buildRoadGraph(
  [
    [0, -100],
    [100, 0],
    [0, 100],
    [-100, 0],
  ].map(([x = 0, z = 0]) => [
    { x: 0, z: 0 },
    { x: x / 2, z: z / 2 },
    { x, z },
  ]),
  1,
);

function routePoints(route: Route): [number, number][] {
  return [...route.xs].map((x, index) => [x, route.zs[index] ?? 0]);
}

describe('road graph', () => {
  it('joins lines that meet into one node', () => {
    // Four arms of three points share the origin: 1 + 4 * 2 nodes, 8 edges.
    expect(CROSS.xs.length).toBe(9);
    expect(CROSS.edgeA.length).toBe(8);
    const origin = [...CROSS.xs].findIndex((x, index) => x === 0 && CROSS.zs[index] === 0);
    const degree = (CROSS.offsets[origin + 1] ?? 0) - (CROSS.offsets[origin] ?? 0);
    expect(degree).toBe(4);
  });

  it('snaps a point to the nearest point of the network', () => {
    const snap = snapToGraph(CROSS, 30, -70, createSnap());
    expect(snap.x).toBeCloseTo(0);
    expect(snap.z).toBeCloseTo(-70);
    expect(snap.distance).toBeCloseTo(30);
  });

  it('finds the shortest way over the roads with A*', () => {
    // From the end of the north arm to the end of the east arm: through the junction.
    const route = findRoute(CROSS, { x: 0, z: -100 }, { x: 100, z: 0 });
    expect(route.onRoads).toBe(true);
    expect(route.length).toBeCloseTo(200);
    expect(routePoints(route)).toContainEqual([0, 0]);
  });

  it('leaves the road at both ends for a point off it', () => {
    const route = findRoute(CROSS, { x: 10, z: -90 }, { x: 90, z: 15 });
    expect(route.onRoads).toBe(true);
    const points = routePoints(route);
    expect(points[0]).toEqual([10, -90]);
    expect(points.at(-1)).toEqual([90, 15]);
    // Onto the north arm at (0, -90), off the east arm at (90, 0).
    expect(points[1]?.[0]).toBeCloseTo(0);
    expect(points[1]?.[1]).toBeCloseTo(-90);
    expect(points.at(-2)?.[0]).toBeCloseTo(90);
    expect(points.at(-2)?.[1]).toBeCloseTo(0);
    expect(route.length).toBeCloseTo(10 + 90 + 90 + 15);
  });

  it('goes straight when walking across is cheaper than the roads', () => {
    // Two points either side of the north arm's middle, 20 m apart.
    const route = findRoute(CROSS, { x: -10, z: -50 }, { x: 10, z: -50 });
    expect(route.onRoads).toBe(false);
    expect(route.xs.length).toBe(2);
    expect(route.length).toBeCloseTo(20);
  });

  it('keeps to the roads when the straight line costs more', () => {
    // 70 m across the corner between two arms costs more than the road.
    const from = { x: 0, z: -60 };
    const to = { x: 60, z: 0 };
    const straight = Math.hypot(60, 60) * OFF_ROAD_FACTOR;
    expect(straight).toBeGreaterThan(120);
    const route = findRoute(CROSS, from, to);
    expect(route.onRoads).toBe(true);
    expect(route.length).toBeCloseTo(120);
  });

  it('crosses an open area straight instead of detouring to the road', () => {
    // 9 m beside the north arm, 36 m along it: the road costs less than the field...
    const from = { x: 9, z: -40 };
    const to = { x: 9, z: -76 };
    expect(findRoute(CROSS, from, to).onRoads).toBe(true);
    // ...but not in an open area, where the ground is as good as the road.
    const square = (x: number, z: number): number | undefined =>
      Math.abs(x) < 50 && z < 0 && z > -100 ? 1 : undefined;
    const route = findRoute(CROSS, from, to, { areaOf: square });
    expect(route.onRoads).toBe(false);
    expect(route.length).toBeCloseTo(36);
    // Out of the area, the road again.
    const outside = findRoute(CROSS, { x: 9, z: 40 }, { x: 9, z: 76 }, { areaOf: square });
    expect(outside.onRoads).toBe(true);
  });

  it('follows one edge when both points snap to it', () => {
    const route = findRoute(CROSS, { x: 0, z: -80 }, { x: 0, z: -60 });
    expect(route.length).toBeCloseTo(20);
  });
});

describe('the roads of the region', () => {
  it('reach every lake from Town along its road', () => {
    const graph = worldRoadGraph();
    const town = placeOf(0);
    for (const lakeId of LAKE_IDS) {
      const landing = lakeSite(lakeId).landing;
      const route = findRoute(graph, town, landing);
      expect(route.onRoads).toBe(true);
      // The thinned road is a few meters shorter than the curve it follows, never longer.
      expect(route.length).toBeLessThanOrEqual(roadLength(lakeId) + 1);
      expect(route.length).toBeGreaterThan(roadLength(lakeId) * 0.98);
      // Every point of the route lies on a road surface.
      for (let index = 0; index < route.xs.length; index += 1) {
        expect(roadEdgeDistance(route.xs[index] ?? 0, route.zs[index] ?? 0)).toBeLessThan(0.5);
      }
    }
  });

  it('routes from one lake to another through the junction', () => {
    const graph = worldRoadGraph();
    const route = findRoute(graph, lakeSite(1).landing, lakeSite(4).landing);
    expect(route.length).toBeGreaterThan((roadLength(1) + roadLength(4)) * 0.98);
    expect(route.length).toBeLessThanOrEqual(roadLength(1) + roadLength(4) + 1);
    const points = routePoints(route);
    expect(points.some(([x, z]) => Math.hypot(x, z) < 0.5)).toBe(true);
  });
});
