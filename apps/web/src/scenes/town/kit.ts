import { Mat4, Mesh, PRIMITIVE_TRIANGLES, Quat, Vec3, type GraphicsDevice } from 'playcanvas';

import { linearColor } from '../../engine/math/color.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';

/**
 * A small kit for the low poly placeholders of Town and its people (ADR 0003): a model is a
 * list of parts (boxes, prisms, cylinders, cones, pyramids, and rough spheres), each in one
 * color of the shared palette, merged into one set of triangles with vertex colors. One model is
 * then one draw call with the shared vertex color material, and its solid parts double as
 * colliders.
 *
 * Every part stands on its base: `at` is the center of its base in the model's frame, where +Z
 * is the front and Y is up (PRD 15.1). Pure geometry: `mergeParts` runs without a graphics
 * device, and `meshOfParts` turns its result into a PlayCanvas mesh. The shapes are the ones
 * three.js built for this kit (same vertices, same sides, same first side), so the placeholders
 * look as they did before the engine moved (ADR 0010).
 */

export type PartShape = 'box' | 'cylinder' | 'cone' | 'pyramid' | 'gable' | 'ball';

export type Triple = readonly [number, number, number];

export interface Part {
  readonly shape: PartShape;
  /** Width along X, height along Y, depth along Z, in meters. A gable's ridge runs along Z. */
  readonly size: Triple;
  /** The center of the base in the model's frame. */
  readonly at: Triple;
  readonly color: string;
  /** Turn around Y in radians, about the base center. */
  readonly turn?: number;
  /** Tilt around X in radians, about the base center (awnings, sloped boards). */
  readonly tilt?: number;
  /** Tilt around Z in radians, about the base center. */
  readonly roll?: number;
  /** Top radius as a share of the bottom radius, for cylinders. */
  readonly taper?: number;
  /** Sides of a cylinder or cone. */
  readonly sides?: number;
  /** True when the player cannot walk through it. Its box becomes a collider. */
  readonly solid?: boolean;
  /** True for a collider without faces: a solid part that is not drawn. */
  readonly hidden?: boolean;
}

/** A collider box of a solid part, in the model's frame. */
export interface SolidBox {
  /** Center of the box. */
  readonly center: Triple;
  /** Half extents along the part's own axes. */
  readonly half: Triple;
  /** Turn around Y of the part, in radians. */
  readonly turn: number;
}

/**
 * Merged parts: unindexed triangles with face normals (flat shading) and linear vertex colors
 * (RGBA), as three's merged geometry held them.
 */
export interface MergedParts {
  /** Three floats per vertex, three vertices per triangle. */
  readonly positions: Float32Array;
  /** The face normal of each triangle at each of its vertices. */
  readonly normals: Float32Array;
  /** Linear RGBA per vertex (three converted the sRGB palette colors the same way). */
  readonly colors: Float32Array;
  readonly vertexCount: number;
}

/** Triangles of a template: nine floats per triangle, wound so they face outward. */
type Triangles = Float32Array;

/**
 * Winds every triangle of a convex shape so it faces away from `center`, the way three's
 * generators wound them (front faces outward).
 */
function outward(points: readonly number[], center: Triple): Triangles {
  const out = Float32Array.from(points);
  for (let at = 0; at < out.length; at += 9) {
    const ax = out[at] ?? 0;
    const ay = out[at + 1] ?? 0;
    const az = out[at + 2] ?? 0;
    const bx = out[at + 3] ?? 0;
    const by = out[at + 4] ?? 0;
    const bz = out[at + 5] ?? 0;
    const cx = out[at + 6] ?? 0;
    const cy = out[at + 7] ?? 0;
    const cz = out[at + 8] ?? 0;
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const mx = (ax + bx + cx) / 3 - center[0];
    const my = (ay + by + cy) / 3 - center[1];
    const mz = (az + bz + cz) / 3 - center[2];
    if (nx * mx + ny * my + nz * mz < 0) {
      // Swap the second and third corner.
      out.set([cx, cy, cz, bx, by, bz], at + 3);
    }
  }
  return out;
}

/** A unit box standing on its base (three's `BoxGeometry(1, 1, 1)` moved up by half). */
function unitBox(): Triangles {
  const points: number[] = [];
  const corner = (x: number, y: number, z: number) => [x - 0.5, y, z - 0.5];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => {
    points.push(...a, ...b, ...d, ...b, ...c, ...d);
  };
  // Bottom, top, then the four sides.
  quad(corner(0, 0, 0), corner(1, 0, 0), corner(1, 0, 1), corner(0, 0, 1));
  quad(corner(0, 1, 0), corner(1, 1, 0), corner(1, 1, 1), corner(0, 1, 1));
  quad(corner(0, 0, 0), corner(1, 0, 0), corner(1, 1, 0), corner(0, 1, 0));
  quad(corner(0, 0, 1), corner(1, 0, 1), corner(1, 1, 1), corner(0, 1, 1));
  quad(corner(0, 0, 0), corner(0, 0, 1), corner(0, 1, 1), corner(0, 1, 0));
  quad(corner(1, 0, 0), corner(1, 0, 1), corner(1, 1, 1), corner(1, 1, 0));
  return outward(points, [0, 0.5, 0]);
}

/** A gable roof of unit size: a triangular prism whose ridge runs along Z, base at y = 0. */
function unitGable(): Triangles {
  // Corners: left and right eave and the ridge, at the back (z = -0.5) and the front (0.5).
  const lb = [-0.5, 0, -0.5];
  const rb = [0.5, 0, -0.5];
  const tb = [0, 1, -0.5];
  const lf = [-0.5, 0, 0.5];
  const rf = [0.5, 0, 0.5];
  const tf = [0, 1, 0.5];
  const faces = [
    [lf, rf, tf], // front gable
    [rb, lb, tb], // back gable
    [lb, lf, tf], // left slope
    [lb, tf, tb],
    [rf, rb, tb], // right slope
    [rf, tb, tf],
    [lb, rb, rf], // underside
    [lb, rf, lf],
  ];
  return Float32Array.from(faces.flat(2));
}

/**
 * three's `CylinderGeometry(radiusTop, radiusBottom, height, sides)`, one height segment, closed,
 * moved so its base stands at y = 0: side `x` starts at angle `x / sides` of a turn from +Z
 * toward +X. A top radius of 0 makes three's `ConeGeometry`, without a top cap.
 */
export function cylinderTriangles(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  sides: number,
): Triangles {
  const points: number[] = [];
  const rim = (radius: number, y: number, side: number) => {
    const theta = (side / sides) * Math.PI * 2;
    return [radius * Math.sin(theta), y, radius * Math.cos(theta)];
  };
  for (let side = 0; side < sides; side += 1) {
    const a = rim(radiusTop, height, side);
    const b = rim(radiusBottom, 0, side);
    const c = rim(radiusBottom, 0, side + 1);
    const d = rim(radiusTop, height, side + 1);
    if (radiusTop > 0) points.push(...a, ...b, ...d);
    if (radiusBottom > 0) points.push(...b, ...c, ...d);
  }
  for (const [radius, y] of [
    [radiusTop, height],
    [radiusBottom, 0],
  ] as const) {
    if (radius <= 0) continue;
    for (let side = 0; side < sides; side += 1) {
      points.push(...rim(radius, y, side), ...rim(radius, y, side + 1), 0, y, 0);
    }
  }
  return outward(points, [0, height / 2, 0]);
}

/** The twelve corners and twenty faces of three's icosahedron. */
const T = (1 + Math.sqrt(5)) / 2;
const ICOSAHEDRON_CORNERS = [
  [-1, T, 0],
  [1, T, 0],
  [-1, -T, 0],
  [1, -T, 0],
  [0, -1, T],
  [0, 1, T],
  [0, -1, -T],
  [0, 1, -T],
  [T, 0, -1],
  [T, 0, 1],
  [-T, 0, -1],
  [-T, 0, 1],
] as const;
const ICOSAHEDRON_FACES = [
  [0, 11, 5],
  [0, 5, 1],
  [0, 1, 7],
  [0, 7, 10],
  [0, 10, 11],
  [1, 5, 9],
  [5, 11, 4],
  [11, 10, 2],
  [10, 7, 6],
  [7, 1, 8],
  [3, 9, 4],
  [3, 4, 2],
  [3, 2, 6],
  [3, 6, 8],
  [3, 8, 9],
  [4, 9, 5],
  [2, 4, 11],
  [6, 2, 10],
  [8, 6, 7],
  [9, 8, 1],
] as const;

/**
 * three's `IcosahedronGeometry(radius, detail)` around the origin: each face cut into a grid of
 * `detail + 1` steps per edge, every point pushed out onto the sphere.
 */
export function icosahedronTriangles(radius: number, detail: number): Triangles {
  const cols = detail + 1;
  const points: number[] = [];
  const corner = (index: number): Triple => {
    const point = ICOSAHEDRON_CORNERS[index] ?? ICOSAHEDRON_CORNERS[0];
    return [point[0], point[1], point[2]];
  };
  const mix = (a: Triple, b: Triple, t: number): Triple => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
  const project = (point: Triple): number[] => {
    const length = Math.hypot(point[0], point[1], point[2]);
    return [
      (point[0] / length) * radius,
      (point[1] / length) * radius,
      (point[2] / length) * radius,
    ];
  };
  for (const [ia, ib, ic] of ICOSAHEDRON_FACES) {
    const a = corner(ia);
    const b = corner(ib);
    const c = corner(ic);
    // The grid of three's `subdivideFace`: row i runs from a to b, moved i steps toward c.
    const grid: Triple[][] = [];
    for (let i = 0; i <= cols; i += 1) {
      const aj = mix(a, c, i / cols);
      const bj = mix(b, c, i / cols);
      const rows = cols - i;
      const row: Triple[] = [];
      for (let j = 0; j <= rows; j += 1)
        row.push(j === 0 && i === cols ? aj : mix(aj, bj, j / rows));
      grid.push(row);
    }
    const at = (i: number, j: number): Triple => grid[i]?.[j] ?? a;
    for (let i = 0; i < cols; i += 1) {
      for (let j = 0; j < 2 * (cols - i) - 1; j += 1) {
        const k = Math.floor(j / 2);
        if (j % 2 === 0) {
          points.push(...project(at(i, k + 1)), ...project(at(i + 1, k)), ...project(at(i, k)));
        } else {
          points.push(
            ...project(at(i, k + 1)),
            ...project(at(i + 1, k + 1)),
            ...project(at(i + 1, k)),
          );
        }
      }
    }
  }
  return outward(points, [0, 0, 0]);
}

/** Moves every point of a template. */
function lifted(triangles: Triangles, y: number): Triangles {
  const out = Float32Array.from(triangles);
  for (let at = 1; at < out.length; at += 3) out[at] = (out[at] ?? 0) + y;
  return out;
}

/** Unit templates, base at y = 0, 1 meter wide, tall, and deep. Never modified. */
const BOX = unitBox();
const BALL = lifted(icosahedronTriangles(0.5, 0), 0.5);
const GABLE = unitGable();
/**
 * A cone with four sides turned by 45 degrees has a square base; this radius makes it 1 wide
 * (three's `ConeGeometry(SQRT1_2, 1, 4).rotateY(PI / 4)`).
 */
const PYRAMID = (() => {
  const cone = cylinderTriangles(0, Math.SQRT1_2, 1, 4);
  const cos = Math.cos(Math.PI / 4);
  const sin = Math.sin(Math.PI / 4);
  const out = Float32Array.from(cone);
  for (let at = 0; at < out.length; at += 3) {
    const x = cone[at] ?? 0;
    const z = cone[at + 2] ?? 0;
    out[at] = x * cos + z * sin;
    out[at + 2] = -x * sin + z * cos;
  }
  return out;
})();

const cylinders = new Map<string, Triangles>();

function cylinder(sides: number, taper: number): Triangles {
  const key = `${sides}:${taper}`;
  let triangles = cylinders.get(key);
  if (triangles === undefined) {
    triangles = cylinderTriangles(0.5 * taper, 0.5, 1, sides);
    cylinders.set(key, triangles);
  }
  return triangles;
}

const cones = new Map<number, Triangles>();

function cone(sides: number): Triangles {
  let triangles = cones.get(sides);
  if (triangles === undefined) {
    triangles = cylinderTriangles(0, 0.5, 1, sides);
    cones.set(sides, triangles);
  }
  return triangles;
}

function template(part: Part): Triangles {
  switch (part.shape) {
    case 'box':
      return BOX;
    case 'ball':
      return BALL;
    case 'gable':
      return GABLE;
    case 'pyramid':
      return PYRAMID;
    case 'cylinder':
      return cylinder(part.sides ?? 8, part.taper ?? 1);
    case 'cone':
      return cone(part.sides ?? 6);
  }
}

const MATRIX = new Mat4();
const ROTATION = new Quat();
const POSITION = new Vec3();
const SCALE = new Vec3();
const VERTEX = new Vec3();

/** The transform of a part: scale to size, tilt and roll, turn, then move to its base. */
function partMatrix(part: Part): Mat4 {
  // three's Euler order YXZ: turn, then tilt, then roll.
  quatFromEuler(ROTATION, part.tilt ?? 0, part.turn ?? 0, part.roll ?? 0, 'YXZ');
  SCALE.set(part.size[0], part.size[1], part.size[2]);
  POSITION.set(part.at[0], part.at[1], part.at[2]);
  return MATRIX.setTRS(POSITION, ROTATION, SCALE);
}

/**
 * One set of triangles for many parts: positions, linear vertex colors, and face normals (flat
 * shading), unindexed.
 */
export function mergeParts(parts: readonly Part[]): MergedParts {
  const drawn = parts.filter((part) => part.hidden !== true);
  const vertexCount = drawn.reduce((sum, part) => sum + template(part).length / 3, 0);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 4);
  let vertex = 0;
  for (const part of drawn) {
    const source = template(part);
    const matrix = partMatrix(part);
    const [r, g, b] = linearColor(part.color);
    for (let at = 0; at < source.length; at += 3) {
      VERTEX.set(source[at] ?? 0, source[at + 1] ?? 0, source[at + 2] ?? 0);
      matrix.transformPoint(VERTEX, VERTEX);
      positions.set([VERTEX.x, VERTEX.y, VERTEX.z], vertex * 3);
      colors.set([r, g, b, 1], vertex * 4);
      vertex += 1;
    }
  }
  faceNormals(positions, normals);
  return { positions, normals, colors, vertexCount };
}

/** Writes the normal of each triangle into its three vertices (three's `computeVertexNormals`). */
export function faceNormals(positions: Float32Array, normals: Float32Array): void {
  for (let at = 0; at + 8 < positions.length; at += 9) {
    const ax = positions[at] ?? 0;
    const ay = positions[at + 1] ?? 0;
    const az = positions[at + 2] ?? 0;
    const e1x = (positions[at + 3] ?? 0) - ax;
    const e1y = (positions[at + 4] ?? 0) - ay;
    const e1z = (positions[at + 5] ?? 0) - az;
    const e2x = (positions[at + 6] ?? 0) - ax;
    const e2y = (positions[at + 7] ?? 0) - ay;
    const e2z = (positions[at + 8] ?? 0) - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const length = Math.hypot(nx, ny, nz);
    if (length > 0) {
      nx /= length;
      ny /= length;
      nz /= length;
    }
    for (let corner = 0; corner < 3; corner += 1) normals.set([nx, ny, nz], at + corner * 3);
  }
}

/** A PlayCanvas mesh of merged parts, on one graphics device. The caller owns it. */
export function meshOfParts(device: GraphicsDevice, merged: MergedParts): Mesh {
  const mesh = new Mesh(device);
  mesh.setPositions(merged.positions);
  mesh.setNormals(merged.normals);
  mesh.setColors(merged.colors, 4);
  mesh.update(PRIMITIVE_TRIANGLES);
  return mesh;
}

/** Triangles of merged parts. */
export function triangleCount(merged: MergedParts): number {
  return merged.vertexCount / 3;
}

/** The colliders of the solid parts: each part's box, whatever its shape. */
export function solidBoxes(parts: readonly Part[]): SolidBox[] {
  return parts
    .filter((part) => part.solid === true)
    .map((part) => ({
      center: [part.at[0], part.at[1] + part.size[1] / 2, part.at[2]],
      half: [part.size[0] / 2, part.size[1] / 2, part.size[2] / 2],
      turn: part.turn ?? 0,
    }));
}

/** The same parts moved and turned as one group, for pieces placed inside a bigger model. */
export function placeParts(parts: readonly Part[], at: Triple, turn = 0): Part[] {
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return parts.map((part) => ({
    ...part,
    at: [
      at[0] + part.at[0] * cos + part.at[2] * sin,
      at[1] + part.at[1],
      at[2] - part.at[0] * sin + part.at[2] * cos,
    ],
    turn: (part.turn ?? 0) + turn,
  }));
}
