import { BRIDGE_ROAD_METERS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { bridgeOf, forwardOf, pointAlong } from '../world-layout.ts';
import { linearOf } from './colors.ts';
import { ROAD_COLORS } from './palette.ts';
import { buildRoadMesh, inRoadGap, segmentPieces } from './road-mesh.ts';
import { buildRoadCollider, roadSurfaceHeight } from './road-surface.ts';

/** How many vertices of a mesh lie within `radius` meters of a point on the ground. */
function verticesNear(positions: Float32Array, x: number, z: number, radius: number): number {
  let count = 0;
  for (let offset = 0; offset < positions.length; offset += 3) {
    const dx = (positions[offset] ?? 0) - x;
    const dz = (positions[offset + 2] ?? 0) - z;
    if (Math.hypot(dx, dz) < radius) count += 1;
  }
  return count;
}

describe('road gaps', () => {
  it('leave out the segments that lie inside a gap, and only on their road', () => {
    const gaps = [{ lakeId: 1, start: 372, end: 412 }] as const;
    expect(inRoadGap(gaps, 1, 380, 386)).toBe(true);
    expect(inRoadGap(gaps, 1, 368, 374)).toBe(false);
    expect(inRoadGap(gaps, 2, 380, 386)).toBe(false);
  });

  it('stop the Village Pond ribbon where the Bridge Creek approaches begin', () => {
    const bridge = bridgeOf(1);
    if (bridge === undefined) throw new Error('The Village Pond road has a bridge.');
    const whole = buildRoadMesh([1]);
    const gapped = buildRoadMesh([1], [{ lakeId: 1, start: bridge.start, end: bridge.end }]);
    expect(gapped.positions.length).toBeLessThan(whole.positions.length);
    const middle = pointAlong(1, (bridge.start + bridge.end) / 2);
    expect(verticesNear(whole.positions, middle.x, middle.z, 14)).toBeGreaterThan(0);
    expect(verticesNear(gapped.positions, middle.x, middle.z, 14)).toBe(0);
    // The ribbon still reaches both ends of the span.
    for (const meters of [bridge.start - 3, bridge.end + 3]) {
      const end = pointAlong(1, meters);
      expect(verticesNear(gapped.positions, end.x, end.z, 4)).toBeGreaterThan(0);
    }
  });
});

describe('the ribbon at the edge of a gap', () => {
  const bridge = bridgeOf(1);
  if (bridge === undefined) throw new Error('The Village Pond road has a bridge.');
  const gaps = [{ lakeId: 1, start: bridge.start, end: bridge.end }] as const;

  it('cuts a segment that crosses a gap edge, keeping the outside surface', () => {
    expect(segmentPieces(gaps, 1, 366.8, 373)).toEqual([
      { from: 0, to: (bridge.start - 366.8) / (373 - 366.8), keeps: 'here' },
    ]);
    expect(segmentPieces(gaps, 1, 410.8, 417.1)).toEqual([
      { from: (bridge.end - 410.8) / (417.1 - 410.8), to: 1, keeps: 'next' },
    ]);
    expect(segmentPieces(gaps, 1, 380, 386)).toEqual([]);
    expect(segmentPieces(gaps, 1, 300, 306)).toEqual([{ from: 0, to: 1, keeps: 'both' }]);
    expect(segmentPieces(gaps, 2, 380, 386)).toEqual([{ from: 0, to: 1, keeps: 'both' }]);
  });

  it('draws no planks past the span, and no ribbon inside it', () => {
    const { positions, colors } = buildRoadMesh([1], gaps);
    const plank = [linearOf(ROAD_COLORS.plank), linearOf(ROAD_COLORS.plankEdge)];
    const start = pointAlong(1, bridge.start);
    const along = forwardOf(start.heading);
    for (let vertex = 0; vertex * 3 < positions.length; vertex += 1) {
      const x = positions[vertex * 3] ?? 0;
      const z = positions[vertex * 3 + 2] ?? 0;
      // Meters past the start of the span along the road. The road bends a little over the
      // bridge, so the square ends of the ribbon project up to half a meter off the span's ends.
      const past = (x - start.x) * along.x + (z - start.z) * along.z;
      const span = bridge.end - bridge.start;
      if (Math.abs(x - start.x) + Math.abs(z - start.z) > 80) continue;
      expect(past < 0.75 || past > span - 0.75, `vertex ${String(past)} m into the span`).toBe(
        true,
      );
      const color = [colors[vertex * 3], colors[vertex * 3 + 1], colors[vertex * 3 + 2]];
      for (const wood of plank) expect(color).not.toEqual([...wood]);
    }
  });

  it('meets the edges of the span at the creek road width, drawn, walked, and driven the same', () => {
    const collider = buildRoadCollider([1], gaps);
    for (const [meters, side] of [
      [bridge.start - 0.05, -1],
      [bridge.end + 0.05, 1],
    ] as const) {
      const at = pointAlong(1, meters);
      const right = { x: forwardOf(at.heading).z, z: -forwardOf(at.heading).x };
      // Inside the edge of the creek's road, which the apron (`road-apron.ts`) narrows to.
      const off = BRIDGE_ROAD_METERS / 2 - 0.2;
      const x = at.x + right.x * off;
      const z = at.z + right.z * off;
      expect(roadSurfaceHeight(x, z, gaps)).toBeGreaterThan(0);
      const inside = pointAlong(1, meters - side * 0.3);
      expect(roadSurfaceHeight(inside.x, inside.z, gaps)).toBe(-Infinity);
    }
    expect(collider.indices.length % 3).toBe(0);
    for (const index of collider.indices) expect(index).toBeLessThan(collider.vertices.length / 3);
  });
});
