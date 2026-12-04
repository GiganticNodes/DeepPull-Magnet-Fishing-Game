import { Mat4, Quat, Vec3 } from 'playcanvas';

import { quatFromEuler } from '../../engine/math/euler.ts';
import { linearOf } from '../../systems/terrain/colors.ts';
import { hashUnit } from '../../systems/terrain/random.ts';

/**
 * Low poly placeholders built from a few primitives (open world plan ruling 6): each part has
 * a shape, a place, a size, and one flat color, and the parts merge into one geometry with
 * vertex colors, so a whole tree or sign is one draw call and every placeholder shares one
 * material (ADR 0003). Shapes are faceted on purpose: flat shading on few faces is the style
 * of the game (PRD 15.1). Parts can carry a limb tag that the animal shader animates.
 *
 * Pure: geometry is plain arrays (`PartsGeometry`), turned into a PlayCanvas mesh by
 * `meshFromArrays` (`engine/scene/mesh-data.ts`). The unit shapes reproduce three's primitives
 * of the same parameters vertex for vertex (`BoxGeometry(1, 1, 1)`,
 * `CylinderGeometry(0.5, 0.5, 1, n)`, `ConeGeometry(0.5, 1, n)`, and the icosahedron,
 * dodecahedron, and octahedron of radius 0.5 and detail 0), so the jitter moves the same corners
 * as before.
 */

/** A non-indexed triangle list: three vertices per triangle, three floats per vertex. */
type Triangles = Float32Array;

/** three's `BoxGeometry(1, 1, 1)` as triangles, in three's face order (+X, -X, +Y, -Y, +Z, -Z). */
function boxTriangles(): Triangles {
  const out: number[] = [];
  // u, v, w are axis indices; the plane sits at w = depth / 2.
  const plane = (
    u: number,
    v: number,
    w: number,
    udir: number,
    vdir: number,
    width: number,
    height: number,
    depth: number,
  ) => {
    const corners: number[][] = [];
    for (let iy = 0; iy < 2; iy += 1) {
      const y = iy * height - height / 2;
      for (let ix = 0; ix < 2; ix += 1) {
        const x = ix * width - width / 2;
        const vertex = [0, 0, 0];
        vertex[u] = x * udir;
        vertex[v] = y * vdir;
        vertex[w] = depth / 2;
        corners.push(vertex);
      }
    }
    // a = (0, 0), b = (0, 1), c = (1, 1), d = (1, 0) in (ix, iy); faces (a, b, d) and (b, c, d).
    const a = corners[0] ?? [];
    const b = corners[2] ?? [];
    const c = corners[3] ?? [];
    const d = corners[1] ?? [];
    for (const vertex of [a, b, d, b, c, d]) out.push(...vertex);
  };
  plane(2, 1, 0, -1, -1, 1, 1, 1);
  plane(2, 1, 0, 1, -1, 1, 1, -1);
  plane(0, 2, 1, 1, 1, 1, 1, 1);
  plane(0, 2, 1, 1, -1, 1, 1, -1);
  plane(0, 1, 2, 1, -1, 1, 1, 1);
  plane(0, 1, 2, -1, -1, 1, 1, -1);
  return Float32Array.from(out);
}

/**
 * three's `CylinderGeometry(radiusTop, radiusBottom, 1, radialSegments, 1, openEnded)` as
 * triangles: the side, then the top cap, then the bottom cap.
 */
function cylinderTriangles(
  radiusTop: number,
  radiusBottom: number,
  radialSegments: number,
  openEnded: boolean,
): Triangles {
  const height = 1;
  const half = height / 2;
  const vertices: (readonly [number, number, number])[] = [];
  const indices: number[] = [];
  const rows: number[][] = [];
  for (let y = 0; y <= 1; y += 1) {
    const row: number[] = [];
    const radius = y * (radiusBottom - radiusTop) + radiusTop;
    for (let x = 0; x <= radialSegments; x += 1) {
      const theta = (x / radialSegments) * Math.PI * 2;
      row.push(vertices.length);
      vertices.push([radius * Math.sin(theta), -y * height + half, radius * Math.cos(theta)]);
    }
    rows.push(row);
  }
  const top = rows[0] ?? [];
  const bottom = rows[1] ?? [];
  for (let x = 0; x < radialSegments; x += 1) {
    const a = top[x] ?? 0;
    const b = bottom[x] ?? 0;
    const c = bottom[x + 1] ?? 0;
    const d = top[x + 1] ?? 0;
    if (radiusTop > 0) indices.push(a, b, d);
    if (radiusBottom > 0) indices.push(b, c, d);
  }
  const cap = (isTop: boolean) => {
    const radius = isTop ? radiusTop : radiusBottom;
    const sign = isTop ? 1 : -1;
    const centerStart = vertices.length;
    for (let x = 1; x <= radialSegments; x += 1) vertices.push([0, half * sign, 0]);
    const ringStart = vertices.length;
    for (let x = 0; x <= radialSegments; x += 1) {
      const theta = (x / radialSegments) * Math.PI * 2;
      vertices.push([radius * Math.sin(theta), half * sign, radius * Math.cos(theta)]);
    }
    for (let x = 0; x < radialSegments; x += 1) {
      const center = centerStart + x;
      const ring = ringStart + x;
      if (isTop) indices.push(ring, ring + 1, center);
      else indices.push(ring + 1, ring, center);
    }
  };
  if (!openEnded) {
    if (radiusTop > 0) cap(true);
    if (radiusBottom > 0) cap(false);
  }
  const out = new Float32Array(indices.length * 3);
  for (const [at, index] of indices.entries()) {
    const vertex = vertices[index] ?? [0, 0, 0];
    out[at * 3] = vertex[0];
    out[at * 3 + 1] = vertex[1];
    out[at * 3 + 2] = vertex[2];
  }
  return out;
}

/**
 * three's `PolyhedronGeometry(vertices, indices, 0.5, 0)` as triangles: each face as
 * (b, c, a), every corner pushed out to the radius.
 */
function polyhedronTriangles(vertices: readonly number[], indices: readonly number[]): Triangles {
  const radius = 0.5;
  const out = new Float32Array(indices.length * 3);
  let at = 0;
  const push = (index: number) => {
    const x = vertices[index * 3] ?? 0;
    const y = vertices[index * 3 + 1] ?? 0;
    const z = vertices[index * 3 + 2] ?? 0;
    const inverse = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    out[at] = x * inverse * radius;
    out[at + 1] = y * inverse * radius;
    out[at + 2] = z * inverse * radius;
    at += 3;
  };
  for (let face = 0; face < indices.length; face += 3) {
    push(indices[face + 1] ?? 0);
    push(indices[face + 2] ?? 0);
    push(indices[face] ?? 0);
  }
  return out;
}

const PHI = (1 + Math.sqrt(5)) / 2;

function icosahedronTriangles(): Triangles {
  const t = PHI;
  return polyhedronTriangles(
    [
      -1,
      t,
      0,
      1,
      t,
      0,
      -1,
      -t,
      0,
      1,
      -t,
      0,
      0,
      -1,
      t,
      0,
      1,
      t,
      0,
      -1,
      -t,
      0,
      1,
      -t,
      t,
      0,
      -1,
      t,
      0,
      1,
      -t,
      0,
      -1,
      -t,
      0,
      1,
    ],
    [
      0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1,
      8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1,
    ],
  );
}

function dodecahedronTriangles(): Triangles {
  const t = PHI;
  const r = 1 / t;
  return polyhedronTriangles(
    [
      -1,
      -1,
      -1,
      -1,
      -1,
      1,
      -1,
      1,
      -1,
      -1,
      1,
      1,
      1,
      -1,
      -1,
      1,
      -1,
      1,
      1,
      1,
      -1,
      1,
      1,
      1,
      0,
      -r,
      -t,
      0,
      -r,
      t,
      0,
      r,
      -t,
      0,
      r,
      t,
      -r,
      -t,
      0,
      -r,
      t,
      0,
      r,
      -t,
      0,
      r,
      t,
      0,
      -t,
      0,
      -r,
      t,
      0,
      -r,
      -t,
      0,
      r,
      t,
      0,
      r,
    ],
    [
      3, 11, 7, 3, 7, 15, 3, 15, 13, 7, 19, 17, 7, 17, 6, 7, 6, 15, 17, 4, 8, 17, 8, 10, 17, 10, 6,
      8, 0, 16, 8, 16, 2, 8, 2, 10, 0, 12, 1, 0, 1, 18, 0, 18, 16, 6, 10, 2, 6, 2, 13, 6, 13, 15, 2,
      16, 18, 2, 18, 3, 2, 3, 13, 18, 1, 9, 18, 9, 11, 18, 11, 3, 4, 14, 12, 4, 12, 0, 4, 0, 8, 11,
      9, 5, 11, 5, 19, 11, 19, 7, 19, 5, 14, 19, 14, 4, 19, 4, 17, 1, 12, 14, 1, 14, 5, 1, 5, 9,
    ],
  );
}

function octahedronTriangles(): Triangles {
  return polyhedronTriangles(
    [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1],
    [0, 2, 4, 0, 4, 3, 0, 3, 5, 0, 5, 2, 1, 2, 5, 1, 5, 3, 1, 3, 4, 1, 4, 2],
  );
}

/** The unit shapes parts are made of, each centered on the origin and 1 meter across. */
export const SHAPES = {
  box: boxTriangles(),
  /** A six sided prism. */
  prism: cylinderTriangles(0.5, 0.5, 6, false),
  /** A five sided prism, for thin trunks and posts. */
  post: cylinderTriangles(0.5, 0.5, 5, false),
  /** A three sided prism, for triangular plates. */
  sliver: cylinderTriangles(0.5, 0.5, 3, false),
  /** A three sided tube without ends: the cheapest trunk, for distant trees. */
  stick: cylinderTriangles(0.5, 0.5, 3, true),
  /** A twelve sided disc of height 1, for round signs and wheels. */
  disc: cylinderTriangles(0.5, 0.5, 12, false),
  cone: cylinderTriangles(0, 0.5, 6, false),
  /** A six sided cone without its base: the far level of a conifer. */
  spire: cylinderTriangles(0, 0.5, 6, true),
  /** A three sided pyramid, for signs and leaves. */
  pyramid: cylinderTriangles(0, 0.5, 3, false),
  /** A four sided pyramid. */
  wedge: cylinderTriangles(0, 0.5, 4, false),
  blob: icosahedronTriangles(),
  stone: dodecahedronTriangles(),
  gem: octahedronTriangles(),
} as const satisfies Readonly<Record<string, Triangles>>;

export type ShapeName = keyof typeof SHAPES;

export type Triple = readonly [number, number, number];

export interface Part {
  readonly shape: ShapeName;
  /** sRGB hex, as in CSS. */
  readonly color: number;
  readonly position?: Triple;
  /** Euler angles in radians, XYZ order. */
  readonly rotation?: Triple;
  readonly scale?: Triple;
  /** Moves each corner by up to this share of the part's size, the same way for every copy. */
  readonly jitter?: number;
  /** Animation tag for the animal shader: 0 body, 1 and -1 opposite legs, 2 wings. */
  readonly limb?: number;
}

/**
 * Merged parts: a non-indexed triangle list with one flat normal per face and linear vertex
 * colors (three per vertex), plus the limb tag per vertex when it was asked for.
 */
export interface PartsGeometry {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  readonly limbs?: Float32Array;
}

const MATRIX = new Mat4();
const ROTATION = new Quat();
const POSITION = new Vec3();
const SCALE = new Vec3();
const POINT = new Vec3();

/** Writes the flat normal of every triangle onto its three vertices: (C - B) x (A - B). */
export function flatNormals(positions: Float32Array): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let at = 0; at + 8 < positions.length; at += 9) {
    const ax = positions[at] ?? 0;
    const ay = positions[at + 1] ?? 0;
    const az = positions[at + 2] ?? 0;
    const bx = positions[at + 3] ?? 0;
    const by = positions[at + 4] ?? 0;
    const bz = positions[at + 5] ?? 0;
    const cbx = (positions[at + 6] ?? 0) - bx;
    const cby = (positions[at + 7] ?? 0) - by;
    const cbz = (positions[at + 8] ?? 0) - bz;
    const abx = ax - bx;
    const aby = ay - by;
    const abz = az - bz;
    let nx = cby * abz - cbz * aby;
    let ny = cbz * abx - cbx * abz;
    let nz = cbx * aby - cby * abx;
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (length > 0) {
      nx /= length;
      ny /= length;
      nz /= length;
    }
    for (let vertex = 0; vertex < 3; vertex += 1) {
      normals[at + vertex * 3] = nx;
      normals[at + vertex * 3 + 1] = ny;
      normals[at + vertex * 3 + 2] = nz;
    }
  }
  return normals;
}

function partGeometry(part: Part, seed: number, withLimbs: boolean): PartsGeometry {
  const positions = Float32Array.from(SHAPES[part.shape]);
  const count = positions.length / 3;
  if (part.jitter !== undefined && part.jitter > 0) {
    for (let index = 0; index < count; index += 1) {
      const x = positions[index * 3] ?? 0;
      const y = positions[index * 3 + 1] ?? 0;
      const z = positions[index * 3 + 2] ?? 0;
      // The same corner of every face moves the same way, so the shape stays closed.
      const a = Math.round(x * 1_000);
      const b = Math.round(y * 1_000);
      const c = Math.round(z * 1_000);
      positions[index * 3] = x + (hashUnit(a, b, c, seed) - 0.5) * part.jitter;
      positions[index * 3 + 1] = y + (hashUnit(a, b, c, seed + 1) - 0.5) * part.jitter;
      positions[index * 3 + 2] = z + (hashUnit(a, b, c, seed + 2) - 0.5) * part.jitter;
    }
  }
  const [px, py, pz] = part.position ?? [0, 0, 0];
  const [rx, ry, rz] = part.rotation ?? [0, 0, 0];
  const [sx, sy, sz] = part.scale ?? [1, 1, 1];
  MATRIX.setTRS(
    POSITION.set(px, py, pz),
    quatFromEuler(ROTATION, rx, ry, rz, 'XYZ'),
    SCALE.set(sx, sy, sz),
  );
  for (let index = 0; index < count; index += 1) {
    POINT.set(
      positions[index * 3] ?? 0,
      positions[index * 3 + 1] ?? 0,
      positions[index * 3 + 2] ?? 0,
    );
    MATRIX.transformPoint(POINT, POINT);
    positions[index * 3] = POINT.x;
    positions[index * 3 + 1] = POINT.y;
    positions[index * 3 + 2] = POINT.z;
  }
  const [r, g, b] = linearOf(part.color);
  const colors = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    colors[index * 3] = r;
    colors[index * 3 + 1] = g;
    colors[index * 3 + 2] = b;
  }
  return {
    positions,
    normals: flatNormals(positions),
    colors,
    ...(withLimbs ? { limbs: new Float32Array(count).fill(part.limb ?? 0) } : {}),
  };
}

/** Concatenates geometries; the limb tags stay only when every geometry has them. */
export function mergeParts(geometries: readonly PartsGeometry[]): PartsGeometry {
  const total = geometries.reduce((sum, geometry) => sum + geometry.positions.length, 0);
  const positions = new Float32Array(total);
  const normals = new Float32Array(total);
  const colors = new Float32Array(total);
  const withLimbs = geometries.length > 0 && geometries.every(({ limbs }) => limbs !== undefined);
  const limbs = withLimbs ? new Float32Array(total / 3) : undefined;
  let at = 0;
  for (const geometry of geometries) {
    positions.set(geometry.positions, at);
    normals.set(geometry.normals, at);
    colors.set(geometry.colors, at);
    if (limbs !== undefined && geometry.limbs !== undefined) limbs.set(geometry.limbs, at / 3);
    at += geometry.positions.length;
  }
  return { positions, normals, colors, ...(limbs === undefined ? {} : { limbs }) };
}

const NORMAL_MATRIX = new Mat4();

/**
 * A copy of a geometry moved by `matrix` (three's `geometry.clone().applyMatrix4(matrix)`):
 * positions transformed, normals turned by the inverse transpose and normalized.
 */
export function transformParts(geometry: PartsGeometry, matrix: Mat4): PartsGeometry {
  const positions = new Float32Array(geometry.positions.length);
  const normals = new Float32Array(geometry.normals.length);
  NORMAL_MATRIX.copy(matrix).invert().transpose();
  for (let at = 0; at < positions.length; at += 3) {
    POINT.set(
      geometry.positions[at] ?? 0,
      geometry.positions[at + 1] ?? 0,
      geometry.positions[at + 2] ?? 0,
    );
    matrix.transformPoint(POINT, POINT);
    positions[at] = POINT.x;
    positions[at + 1] = POINT.y;
    positions[at + 2] = POINT.z;
    POINT.set(
      geometry.normals[at] ?? 0,
      geometry.normals[at + 1] ?? 0,
      geometry.normals[at + 2] ?? 0,
    );
    NORMAL_MATRIX.transformVector(POINT, POINT).normalize();
    normals[at] = POINT.x;
    normals[at + 1] = POINT.y;
    normals[at + 2] = POINT.z;
  }
  return {
    positions,
    normals,
    colors: geometry.colors,
    ...(geometry.limbs === undefined ? {} : { limbs: geometry.limbs }),
  };
}

/**
 * Merges parts into one non-indexed geometry with flat normals and vertex colors (and the
 * limb tags when `withLimbs` is set).
 */
export function buildParts(
  parts: readonly Part[],
  options: { readonly seed?: number; readonly withLimbs?: boolean } = {},
): PartsGeometry {
  const seed = options.seed ?? 1;
  return mergeParts(
    parts.map((part, index) => partGeometry(part, seed + index * 13, options.withLimbs ?? false)),
  );
}

/** A part placed by its base: `y` is where its bottom sits, not its center. */
export function standing(
  shape: ShapeName,
  color: number,
  base: Triple,
  size: Triple,
  extra: Omit<Part, 'shape' | 'color' | 'position' | 'scale'> = {},
): Part {
  return {
    shape,
    color,
    position: [base[0], base[1] + size[1] / 2, base[2]],
    scale: size,
    ...extra,
  };
}
