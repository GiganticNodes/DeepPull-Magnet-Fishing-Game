import type { BufferGeometry } from 'three';
import {
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Euler,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Matrix4,
  OctahedronGeometry,
  Quaternion,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { hashUnit } from '../../systems/terrain/random.ts';

/**
 * Low poly placeholders built from a few primitives (open world plan ruling 6): each part has
 * a shape, a place, a size, and one flat color, and the parts merge into one geometry with
 * vertex colors, so a whole tree or sign is one draw call and every placeholder shares one
 * material (ADR 0003). Shapes are faceted on purpose: flat shading on few faces is the style
 * of the game (PRD 15.1). Parts can carry a limb tag that the animal shader animates.
 */

/** The unit shapes parts are made of, each centered on the origin and 1 meter across. */
export const SHAPES = {
  box: new BoxGeometry(1, 1, 1),
  /** A six sided prism. */
  prism: new CylinderGeometry(0.5, 0.5, 1, 6),
  /** A five sided prism, for thin trunks and posts. */
  post: new CylinderGeometry(0.5, 0.5, 1, 5),
  /** A three sided prism, for triangular plates. */
  sliver: new CylinderGeometry(0.5, 0.5, 1, 3),
  /** A three sided tube without ends: the cheapest trunk, for distant trees. */
  stick: new CylinderGeometry(0.5, 0.5, 1, 3, 1, true),
  /** A twelve sided disc of height 1, for round signs and wheels. */
  disc: new CylinderGeometry(0.5, 0.5, 1, 12),
  cone: new ConeGeometry(0.5, 1, 6),
  /** A six sided cone without its base: the far level of a conifer. */
  spire: new ConeGeometry(0.5, 1, 6, 1, true),
  /** A three sided pyramid, for signs and leaves. */
  pyramid: new ConeGeometry(0.5, 1, 3),
  /** A four sided pyramid. */
  wedge: new ConeGeometry(0.5, 1, 4),
  blob: new IcosahedronGeometry(0.5, 0),
  stone: new DodecahedronGeometry(0.5, 0),
  gem: new OctahedronGeometry(0.5, 0),
} as const;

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

const MATRIX = new Matrix4();
const ROTATION = new Quaternion();
const EULER = new Euler();
const POSITION = new Vector3();
const SCALE = new Vector3();
const COLOR = new Color();

function partGeometry(part: Part, seed: number, withLimbs: boolean): BufferGeometry {
  const source = SHAPES[part.shape];
  const geometry = (source.index === null ? source.clone() : source.toNonIndexed()).deleteAttribute(
    'uv',
  );
  const position = geometry.getAttribute('position');
  if (part.jitter !== undefined && part.jitter > 0) {
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      const z = position.getZ(index);
      // The same corner of every face moves the same way, so the shape stays closed.
      const a = Math.round(x * 1_000);
      const b = Math.round(y * 1_000);
      const c = Math.round(z * 1_000);
      position.setXYZ(
        index,
        x + (hashUnit(a, b, c, seed) - 0.5) * part.jitter,
        y + (hashUnit(a, b, c, seed + 1) - 0.5) * part.jitter,
        z + (hashUnit(a, b, c, seed + 2) - 0.5) * part.jitter,
      );
    }
  }
  const [px, py, pz] = part.position ?? [0, 0, 0];
  const [rx, ry, rz] = part.rotation ?? [0, 0, 0];
  const [sx, sy, sz] = part.scale ?? [1, 1, 1];
  MATRIX.compose(
    POSITION.set(px, py, pz),
    ROTATION.setFromEuler(EULER.set(rx, ry, rz)),
    SCALE.set(sx, sy, sz),
  );
  geometry.applyMatrix4(MATRIX);
  geometry.deleteAttribute('normal');
  geometry.computeVertexNormals();
  COLOR.setHex(part.color);
  const colors = new Float32Array(position.count * 3);
  for (let index = 0; index < position.count; index += 1) {
    colors[index * 3] = COLOR.r;
    colors[index * 3 + 1] = COLOR.g;
    colors[index * 3 + 2] = COLOR.b;
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  if (withLimbs) {
    geometry.setAttribute(
      'limb',
      new Float32BufferAttribute(new Float32Array(position.count).fill(part.limb ?? 0), 1),
    );
  }
  return geometry;
}

/**
 * Merges parts into one non-indexed geometry with flat normals and vertex colors (and the
 * `limb` attribute when `withLimbs` is set).
 */
export function buildParts(
  parts: readonly Part[],
  options: { readonly seed?: number; readonly withLimbs?: boolean } = {},
): BufferGeometry {
  const seed = options.seed ?? 1;
  const geometries = parts.map((part, index) =>
    partGeometry(part, seed + index * 13, options.withLimbs ?? false),
  );
  const merged = mergeGeometries(geometries, false);
  for (const geometry of geometries) geometry.dispose();
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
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
