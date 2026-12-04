import { describe, expect, it } from 'vitest';

import { WIDE_ROAD_METERS, bridgeOf, forwardOf, pointAlong, roadOf } from '../world-layout.ts';
import { ROAD_EDGES, ROAD_LIFT, buildRoadMesh } from './road-mesh.ts';
import { buildRoadCollider, creekGaps, roadSurfaceHeight } from './road-surface.ts';

/** A point `across` meters to the right of the road of a lake, `meters` along it. */
function beside(lakeId: 1 | 2 | 3 | 4, meters: number, across: number) {
  const pose = pointAlong(lakeId, meters);
  const forward = forwardOf(pose.heading);
  return { x: pose.x - forward.z * across, z: pose.z + forward.x * across };
}

describe('road surface height', () => {
  it('follows the crown of the asphalt: highest on the center line, lowest at the edge', () => {
    const center = beside(2, 60, 0);
    const lane = beside(2, 60, WIDE_ROAD_METERS / 4);
    const edge = beside(2, 60, WIDE_ROAD_METERS / 2);
    expect(roadSurfaceHeight(center.x, center.z)).toBeCloseTo(ROAD_LIFT + 0.06, 3);
    const laneHeight = roadSurfaceHeight(lane.x, lane.z);
    expect(laneHeight).toBeGreaterThan(ROAD_LIFT + 0.012);
    expect(laneHeight).toBeLessThan(ROAD_LIFT + 0.06);
    expect(roadSurfaceHeight(edge.x, edge.z)).toBeCloseTo(ROAD_LIFT, 3);
  });

  it('is minus infinity off every road', () => {
    const far = beside(2, 60, WIDE_ROAD_METERS / 2 + 3);
    expect(roadSurfaceHeight(far.x, far.z)).toBe(-Infinity);
  });

  it('leaves out the stretches of a gap', () => {
    const bridge = bridgeOf(1);
    if (bridge === undefined) throw new Error('The Village Pond road has a bridge.');
    const middle = beside(1, (bridge.start + bridge.end) / 2, 0);
    expect(roadSurfaceHeight(middle.x, middle.z)).toBeGreaterThan(ROAD_LIFT);
    expect(roadSurfaceHeight(middle.x, middle.z, creekGaps())).toBe(-Infinity);
  });

  it('matches the drawn ribbon at its vertices', () => {
    const { positions } = buildRoadMesh([3]);
    // Every 97th vertex of the ribbon, away from the ends of the road.
    const road = roadOf(3);
    const start = road[2];
    const end = road.at(-3);
    if (start === undefined || end === undefined) throw new Error('The road has points.');
    let checked = 0;
    for (let offset = 0; offset < positions.length; offset += 3 * 97) {
      const x = positions[offset] ?? 0;
      const y = positions[offset + 1] ?? 0;
      const z = positions[offset + 2] ?? 0;
      if (Math.hypot(x - start.x, z - start.z) < 30 || Math.hypot(x - end.x, z - end.z) < 30) {
        continue;
      }
      expect(Math.abs(roadSurfaceHeight(x, z) - y)).toBeLessThan(0.01);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe('road collider', () => {
  it('shares the edges of every cross section and keeps the gaps open', () => {
    const whole = buildRoadCollider([1]);
    const sections = roadOf(1).length;
    expect(whole.vertices.length).toBe(sections * ROAD_EDGES * 3);
    // Two triangles per strip per segment.
    expect(whole.indices.length).toBe((sections - 1) * (ROAD_EDGES - 1) * 6);
    const gapped = buildRoadCollider([1], creekGaps());
    expect(gapped.indices.length).toBeLessThan(whole.indices.length);
    for (const index of whole.indices) expect(index).toBeLessThan(sections * ROAD_EDGES);
  });

  it('lies where the drawn ribbon lies', () => {
    const { vertices } = buildRoadCollider([2]);
    const mesh = buildRoadMesh([2]);
    const heights = new Set<number>();
    for (let offset = 1; offset < mesh.positions.length; offset += 3) {
      heights.add(Math.round((mesh.positions[offset] ?? 0) * 1e4));
    }
    for (let offset = 1; offset < vertices.length; offset += 3) {
      expect(heights.has(Math.round((vertices[offset] ?? 0) * 1e4))).toBe(true);
    }
  });
});
