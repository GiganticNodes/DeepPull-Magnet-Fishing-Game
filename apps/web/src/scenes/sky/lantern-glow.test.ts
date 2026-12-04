import { describe, expect, it } from 'vitest';

import { LAMP_POSES } from '../town/town-layout.ts';
import {
  LANTERN_HEIGHT_METERS,
  LANTERN_REACH_METERS,
  lanternOf,
  lanternShell,
  ornateLamps,
} from './lantern-glow.ts';

describe('the lantern of the ornate lamp', () => {
  it("hangs where the asset script puts it: under the arm's end, about 2.9 m up", () => {
    expect(LANTERN_REACH_METERS).toBeCloseTo(0.915, 3);
    expect(LANTERN_HEIGHT_METERS).toBeCloseTo(2.937, 3);
  });

  it('lies a few millimeters outside the panes, all eight sides facing out', () => {
    const { positions, normals, indices } = lanternShell();
    expect(indices.length).toBe(8 * 6);
    type Vec = readonly [number, number, number];
    const read = (array: Float32Array, vertex: number): Vec => [
      array[vertex * 3] ?? 0,
      array[vertex * 3 + 1] ?? 0,
      array[vertex * 3 + 2] ?? 0,
    ];
    const minus = (p: Vec, q: Vec): Vec => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
    const cross = (u: Vec, v: Vec): Vec => [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    for (let triangle = 0; triangle < indices.length; triangle += 3) {
      const [ia, ib, ic] = [0, 1, 2].map((corner) => indices[triangle + corner] ?? 0);
      const a = read(positions, ia ?? 0);
      const b = read(positions, ib ?? 0);
      const c = read(positions, ic ?? 0);
      const face = cross(minus(b, a), minus(c, a));
      // Counter-clockwise seen from outside: the winding's normal points away from the axis.
      const outX = (a[0] + b[0] + c[0]) / 3 - LANTERN_REACH_METERS;
      const outZ = (a[2] + b[2] + c[2]) / 3;
      expect(face[0] * outX + face[2] * outZ).toBeGreaterThan(0);
      // The stored normal agrees with the winding.
      const normal = read(normals, ia ?? 0);
      expect(face[0] * normal[0] + face[1] * normal[1] + face[2] * normal[2]).toBeGreaterThan(0);
    }
    // The panes' apothem: 21.6 px at the bottom, 28.9 px at the top (4 m per 461 px).
    let low = Infinity;
    let high = 0;
    for (let index = 0; index < positions.length; index += 3) {
      const out = Math.hypot(
        (positions[index] ?? 0) - LANTERN_REACH_METERS,
        positions[index + 2] ?? 0,
      );
      low = Math.min(low, out);
      high = Math.max(high, out);
    }
    const octagon = Math.cos(Math.PI / 8);
    expect(low * octagon).toBeGreaterThan(0.187);
    expect(low * octagon).toBeLessThan(0.195);
    expect(high * octagon).toBeGreaterThan(0.251);
    expect(high * octagon).toBeLessThan(0.258);
  });

  it("glows over the road at every ornate lamp, Town's included", () => {
    const lamps = ornateLamps();
    expect(lamps.length).toBeGreaterThan(LAMP_POSES.length);
    for (const lamp of lamps) {
      const lantern = lanternOf(lamp);
      expect(Math.hypot(lantern.x - lamp.x, lantern.z - lamp.z)).toBeCloseTo(
        LANTERN_REACH_METERS * lamp.scale,
        6,
      );
      expect(lantern.y - lamp.y).toBeCloseTo(LANTERN_HEIGHT_METERS * lamp.scale, 6);
    }
  });
});
