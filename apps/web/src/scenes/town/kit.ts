import {
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three';

/**
 * A small kit for the low poly placeholders of Town and its people (ADR 0003): a model is a
 * list of parts (boxes, prisms, cylinders, cones, pyramids, and rough spheres), each in one
 * color of the shared palette, merged into one geometry with vertex colors. One model is then
 * one draw call with the shared vertex color material, and its solid parts double as colliders.
 *
 * Every part stands on its base: `at` is the center of its base in the model's frame, where +Z
 * is the front and Y is up (PRD 15.1). Pure geometry: it runs without a renderer.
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

/** A gable roof of unit size: a triangular prism whose ridge runs along Z, base at y = 0. */
function unitGable(): BufferGeometry {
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
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(faces.flat(2), 3));
  return geometry;
}

/** Unit templates, base at y = 0, 1 meter wide, tall, and deep. Never modified. */
const BOX = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const BALL = new IcosahedronGeometry(0.5, 0).translate(0, 0.5, 0);
const GABLE = unitGable();
// A cone with four sides turned by 45 degrees has a square base; this radius makes it 1 wide.
const PYRAMID = new ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4).translate(0, 0.5, 0);

const cylinders = new Map<string, BufferGeometry>();

function cylinder(sides: number, taper: number): BufferGeometry {
  const key = `${sides}:${taper}`;
  let geometry = cylinders.get(key);
  if (geometry === undefined) {
    geometry = new CylinderGeometry(0.5 * taper, 0.5, 1, sides).translate(0, 0.5, 0);
    cylinders.set(key, geometry);
  }
  return geometry;
}

const cones = new Map<number, BufferGeometry>();

function cone(sides: number): BufferGeometry {
  let geometry = cones.get(sides);
  if (geometry === undefined) {
    geometry = new ConeGeometry(0.5, 1, sides).translate(0, 0.5, 0);
    cones.set(sides, geometry);
  }
  return geometry;
}

function template(part: Part): BufferGeometry {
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

const MATRIX = new Matrix4();
const ROTATION = new Quaternion();
const EULER = new Euler(0, 0, 0, 'YXZ');
const POSITION = new Vector3();
const SCALE = new Vector3();
const COLOR = new Color();

/** The transform of a part: scale to size, tilt and roll, turn, then move to its base. */
function partMatrix(part: Part): Matrix4 {
  EULER.set(part.tilt ?? 0, part.turn ?? 0, part.roll ?? 0);
  ROTATION.setFromEuler(EULER);
  SCALE.set(part.size[0], part.size[1], part.size[2]);
  POSITION.set(part.at[0], part.at[1], part.at[2]);
  return MATRIX.compose(POSITION, ROTATION, SCALE);
}

/**
 * One geometry for many parts: positions, vertex colors, and face normals (flat shading), no
 * index. Its bounding sphere is computed, so culling works.
 */
export function mergeParts(parts: readonly Part[]): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const vertex = new Vector3();
  for (const part of parts) {
    if (part.hidden === true) continue;
    const source = template(part);
    const flat = source.index === null ? source : source.toNonIndexed();
    const matrix = partMatrix(part);
    const position = flat.getAttribute('position');
    COLOR.set(part.color);
    for (let index = 0; index < position.count; index += 1) {
      vertex.fromBufferAttribute(position, index).applyMatrix4(matrix);
      positions.push(vertex.x, vertex.y, vertex.z);
      colors.push(COLOR.r, COLOR.g, COLOR.b);
    }
    if (flat !== source) flat.dispose();
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Triangles of a merged geometry. */
export function triangleCount(geometry: BufferGeometry): number {
  return geometry.getAttribute('position').count / 3;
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
