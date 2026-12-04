import { describe, expect, it } from 'vitest';

import { bridgeOf, pointAlong } from '../world-layout.ts';
import { buildRoadMesh, inRoadGap } from './road-mesh.ts';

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
