import { describe, expect, it } from 'vitest';

import { SKIRT_OPTIONS, buildGroundSkirt, rimEdges, type SkirtSource } from './ground-skirt.ts';

type Point = readonly [number, number];
type Flat = readonly [Point, Point, Point];

/**
 * A disc of ground like a location's coarsest level: a fan from the center to a rim polygon
 * whose corners lie on the circle `edge` meters apart (Forest Lake's LOD2 rim reaches 18.5 m).
 * Every vertex has a color, so the attributes can be followed.
 */
function coarseDisc(edge: number, radius = 75, height = 0): SkirtSource {
  const corners = Math.ceil((2 * Math.PI * radius) / edge);
  const position = [0, height, 0];
  const color = [1, 0, 0];
  for (let corner = 0; corner < corners; corner += 1) {
    const angle = (corner / corners) * 2 * Math.PI;
    position.push(Math.cos(angle) * radius, height, Math.sin(angle) * radius);
    color.push(0, corner / corners, 1);
  }
  const index: number[] = [];
  for (let corner = 0; corner < corners; corner += 1) {
    index.push(0, 1 + ((corner + 1) % corners), 1 + corner);
  }
  return { position, index, attributes: [{ name: 'color', itemSize: 3, array: color }] };
}

/** The triangles of a mesh projected on the ground. */
function flatTriangles(position: ArrayLike<number>, index: ArrayLike<number>): Flat[] {
  const point = (vertex: number): Point => [
    position[vertex * 3] ?? 0,
    position[vertex * 3 + 2] ?? 0,
  ];
  const triangles: Flat[] = [];
  for (let at = 0; at + 2 < index.length; at += 3) {
    triangles.push([point(index[at] ?? 0), point(index[at + 1] ?? 0), point(index[at + 2] ?? 0)]);
  }
  return triangles;
}

function inside([a, b, c]: Flat, x: number, z: number): boolean {
  const side = (p: Point, q: Point) => (q[0] - p[0]) * (z - p[1]) - (q[1] - p[1]) * (x - p[0]);
  const d1 = side(a, b);
  const d2 = side(b, c);
  const d3 = side(c, a);
  const negative = d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9;
  const positive = d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9;
  return !(negative && positive);
}

/**
 * The widest radial gap the triangles leave near the circle: for many directions, how much of
 * the band from `from` to `to` meters no triangle covers.
 */
function worstGap(triangles: readonly Flat[], from: number, to: number): number {
  let worst = 0;
  for (let step = 0; step < 1440; step += 1) {
    const angle = (step / 1440) * 2 * Math.PI + 1e-4;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const near = triangles.filter((triangle) =>
      triangle.some(([x, z]) => Math.hypot(x - cos * from, z - sin * from) < 40),
    );
    let gap = 0;
    for (let radius = from; radius <= to; radius += 0.005) {
      const covered = near.some((triangle) => inside(triangle, cos * radius, sin * radius));
      gap = covered ? gap : gap + 0.005;
    }
    worst = Math.max(worst, gap);
  }
  return worst;
}

describe('the ground skirt', () => {
  const disc = coarseDisc(18.5);
  const ground = flatTriangles(disc.position, disc.index ?? []);

  it('finds the rim edges of a ground and only those', () => {
    const corners = (disc.position.length - 3) / 3;
    expect(rimEdges(disc, SKIRT_OPTIONS)).toHaveLength(corners);
    // A ground whose border lies inside the circle has no rim to fill.
    expect(rimEdges(coarseDisc(18.5, 60), SKIRT_OPTIONS)).toHaveLength(0);
    expect(buildGroundSkirt(coarseDisc(18.5, 60))).toBeUndefined();
  });

  it('closes the gap between a coarse rim and the hole of the region terrain', () => {
    // Without the skirt the straight 18.5 m edges leave up to 0.57 m of the hole uncovered.
    expect(worstGap(ground, 74, 75)).toBeGreaterThan(0.5);
    const skirt = buildGroundSkirt(disc);
    if (skirt === undefined) throw new Error('The disc has a rim.');
    const covered = [...ground, ...flatTriangles(skirt.position, skirt.index)];
    // Nothing is left uncovered inside the circle, nor just past it, where the terrain begins.
    expect(worstGap(covered, 74, SKIRT_OPTIONS.radius + 0.4)).toBe(0);
  });

  it('keeps the height of the rim to the circle and sinks under the terrain past it', () => {
    const skirt = buildGroundSkirt(coarseDisc(18.5, 75, 0.2));
    if (skirt === undefined) throw new Error('The disc has a rim.');
    for (let vertex = 0; vertex < skirt.position.length / 3; vertex += 1) {
      const radius = Math.hypot(
        skirt.position[vertex * 3] ?? 0,
        skirt.position[vertex * 3 + 2] ?? 0,
      );
      const height = skirt.position[vertex * 3 + 1] ?? 0;
      if (radius <= SKIRT_OPTIONS.radius + 0.01) expect(height).toBeCloseTo(0.2, 6);
      else expect(height).toBeCloseTo(0.2 - SKIRT_OPTIONS.drop, 6);
    }
    // Every face points up.
    const { position, index } = skirt;
    for (let at = 0; at + 2 < index.length; at += 3) {
      const [a, b, c] = [index[at] ?? 0, index[at + 1] ?? 0, index[at + 2] ?? 0];
      const e1x = (position[b * 3] ?? 0) - (position[a * 3] ?? 0);
      const e1z = (position[b * 3 + 2] ?? 0) - (position[a * 3 + 2] ?? 0);
      const e2x = (position[c * 3] ?? 0) - (position[a * 3] ?? 0);
      const e2z = (position[c * 3 + 2] ?? 0) - (position[a * 3 + 2] ?? 0);
      expect(e1z * e2x - e1x * e2z).toBeGreaterThanOrEqual(-1e-9);
    }
  });

  it('meets the circle at the height it is given and sinks from there', () => {
    // A terrain edge that leans across the circle, a little over the rim.
    const arcHeight = (x: number, _z: number, rim: number): number => rim + 0.05 + x * 0.001;
    const skirt = buildGroundSkirt(coarseDisc(18.5, 75, 0.2), SKIRT_OPTIONS, arcHeight);
    if (skirt === undefined) throw new Error('The disc has a rim.');
    const far = SKIRT_OPTIONS.radius + SKIRT_OPTIONS.outset;
    let outer = 0;
    for (let vertex = 0; vertex < skirt.position.length / 3; vertex += 1) {
      const x = skirt.position[vertex * 3] ?? 0;
      const z = skirt.position[vertex * 3 + 2] ?? 0;
      if (Math.hypot(x, z) <= SKIRT_OPTIONS.radius + 0.01) continue;
      outer += 1;
      const onCircle = (x * SKIRT_OPTIONS.radius) / far;
      expect(skirt.position[vertex * 3 + 1]).toBeCloseTo(
        arcHeight(onCircle, 0, 0.2) - SKIRT_OPTIONS.drop,
        5,
      );
    }
    expect(outer).toBeGreaterThan(0);
  });

  it('turns the step from a sunken rim up to the terrain toward the location', () => {
    // Bridge Creek's rim lies 0.18 m under the terrain's edge: the skirt rises from the rim to
    // the arc in a near vertical step. A face of it turned outward is culled from inside, and
    // the sky showed under the terrain's edge through it (the dashed line along the seam).
    const skirt = buildGroundSkirt(coarseDisc(1.5, 75, -0.18), SKIRT_OPTIONS, () => 0);
    if (skirt === undefined) throw new Error('The disc has a rim.');
    const { position, index } = skirt;
    const at = (vertex: number, axis: number): number => position[vertex * 3 + axis] ?? 0;
    let steps = 0;
    for (let corner = 0; corner + 2 < index.length; corner += 3) {
      const [a, b, c] = [index[corner] ?? 0, index[corner + 1] ?? 0, index[corner + 2] ?? 0];
      const ys = [at(a, 1), at(b, 1), at(c, 1)];
      // Only the step: faces from the rim's height up to the arc's, inside the outer ring.
      const radii = [a, b, c].map((vertex) => Math.hypot(at(vertex, 0), at(vertex, 2)));
      if (Math.max(...radii) > SKIRT_OPTIONS.radius + 0.01) continue;
      if (Math.min(...ys) > -0.17 || Math.max(...ys) < -0.01) continue;
      steps += 1;
      const e1 = [0, 1, 2].map((axis) => at(b, axis) - at(a, axis));
      const e2 = [0, 1, 2].map((axis) => at(c, axis) - at(a, axis));
      const [e1x = 0, e1y = 0, e1z = 0] = e1;
      const [e2x = 0, e2y = 0, e2z = 0] = e2;
      const normal = [e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x];
      const [nx = 0, ny = 0, nz = 0] = normal;
      const length = Math.hypot(nx, ny, nz);
      const middle = [0, 2].map((axis) => (at(a, axis) + at(b, axis) + at(c, axis)) / 3);
      const [mx = 0, mz = 0] = middle;
      // Facing in, toward the center, and a little up: drawn from anywhere inside.
      expect((-(nx * mx) - nz * mz) / (length * Math.hypot(mx, mz))).toBeGreaterThan(0.9);
      expect(ny / length).toBeGreaterThan(1e-4);
    }
    expect(steps).toBeGreaterThan(300);
  });

  it('carries the attributes of the rim along each edge', () => {
    const skirt = buildGroundSkirt(disc);
    const colors = skirt?.attributes.find((attribute) => attribute.name === 'color');
    if (skirt === undefined || colors === undefined) throw new Error('The skirt has colors.');
    expect(colors.array.length).toBe(skirt.position.length);
    for (let vertex = 0; vertex < skirt.position.length / 3; vertex += 1) {
      // Red belongs to the center vertex only, which is not on the rim.
      expect(colors.array[vertex * 3]).toBe(0);
      expect(colors.array[vertex * 3 + 2]).toBe(1);
    }
  });
});
