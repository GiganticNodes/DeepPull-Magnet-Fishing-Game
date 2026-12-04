import type { SolidGeometry } from './solid-shapes.ts';

/**
 * Small triangle meshes for the collision tests: an axis aligned box with its corners only
 * (no vertex between its base and its top), and a vertical cylinder of many sides.
 */

/** A box from `min` to `max`, as 12 triangles without indices. */
export function boxGeometry(
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): SolidGeometry {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const corner = (index: number): [number, number, number] => [
    index & 1 ? x1 : x0,
    index & 2 ? y1 : y0,
    index & 4 ? z1 : z0,
  ];
  const faces = [
    [0, 1, 3, 2],
    [4, 6, 7, 5],
    [0, 4, 5, 1],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 5, 7, 3],
  ];
  const positions: number[] = [];
  for (const [a = 0, b = 0, c = 0, d = 0] of faces) {
    for (const index of [a, b, c, a, c, d]) positions.push(...corner(index));
  }
  return { positions: Float32Array.from(positions) };
}

/** A vertical cylinder of `sides` sides, as indexed triangles of its wall. */
export function cylinderGeometry(
  x: number,
  z: number,
  radius: number,
  bottom: number,
  top: number,
  sides = 24,
): SolidGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let side = 0; side < sides; side += 1) {
    const angle = (side / sides) * Math.PI * 2;
    const px = x + Math.cos(angle) * radius;
    const pz = z + Math.sin(angle) * radius;
    positions.push(px, bottom, pz, px, top, pz);
    const next = (side + 1) % sides;
    indices.push(side * 2, next * 2, side * 2 + 1, next * 2, next * 2 + 1, side * 2 + 1);
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

/** Joins meshes into one. */
export function joinGeometry(...parts: readonly SolidGeometry[]): SolidGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const part of parts) {
    const base = positions.length / 3;
    positions.push(...Array.from(part.positions));
    const count = part.positions.length / 3;
    if (part.indices === undefined) {
      for (let vertex = 0; vertex < count; vertex += 1) indices.push(base + vertex);
    } else {
      for (const index of Array.from(part.indices)) indices.push(base + index);
    }
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}
