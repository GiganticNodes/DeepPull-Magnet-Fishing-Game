import type { ToolClass } from '@deeppull/game-data';
import { Mesh, type GraphicsDevice } from 'playcanvas';

import { linearColor } from '../../engine/math/color.ts';
import { SharedMesh } from '../../engine/scene/shared-mesh.ts';
import { WORLD_COLORS } from '../../scenes/shared/materials.ts';
import {
  TOW_TRUCK,
  VEHICLE_SPECS,
  wheelPlacements,
  type VehicleShape,
} from '../../systems/driving/vehicle-specs.ts';

/**
 * The placeholder vehicles (open world plan ruling 6): low poly bodies built from a few
 * tapered boxes in the shared palette, merged into one mesh with vertex colors, so that a
 * vehicle costs one draw call and its wheels one more (ADR 0003). They are sized like the real
 * vehicles of `vehicle-specs.ts` and face +Z with the origin at the base center, as the models
 * of the asset batches will. Meshes are built once per graphics device and shared
 * (`SharedMesh`); the vertex data behind them is plain arrays, built once per visit.
 */

type Vec3 = readonly [x: number, y: number, z: number];

interface Part {
  /** Across, up, along. */
  readonly size: Vec3;
  /** The middle of the bottom face. */
  readonly at: Vec3;
  readonly color: string;
  /** Moves the edges of the top face inward: from the front, from the back, from each side. */
  readonly taper?: { readonly front?: number; readonly back?: number; readonly side?: number };
  /** Turns the part about the X axis through its bottom middle: positive lowers the front. */
  readonly tilt?: number;
}

/** Colors of the placeholder vehicles, beside the body color of each class. */
const TRIM = {
  glass: '#2f3d42',
  trim: '#34332f',
  steel: '#4a4f52',
  dark: '#2a2c2d',
  chrome: '#b9b7ae',
  light: '#f2e6b6',
  tail: '#a3322a',
  amber: '#e8862a',
  plate: '#e9e4d2',
  wood: '#7a5a3a',
  crane: '#e0a31f',
  tire: '#262626',
  hub: '#a9a79f',
  hook: WORLD_COLORS.marker,
  towBody: '#e6dcc0',
} as const;

function bodyColor(vehicleClass: ToolClass): string {
  return WORLD_COLORS.vehicles[vehicleClass - 1] ?? WORLD_COLORS.vehicles[0];
}

/** The part and its mirror image across the vehicle. */
function pair(part: Part): readonly Part[] {
  const [x, y, z] = part.at;
  return [part, { ...part, at: [-x, y, z] }];
}

/**
 * Vertex data of a placeholder mesh: positions, normals, and linear RGBA colors per vertex, and
 * three indices per triangle, counter clockwise seen from the front (the face that shows).
 */
export interface MeshData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  readonly indices: Uint16Array | Uint32Array;
}

/** Vertex data being built, as plain arrays. */
interface Builder {
  readonly positions: number[];
  readonly normals: number[];
  readonly colors: number[];
  readonly indices: number[];
}

function builder(): Builder {
  return { positions: [], normals: [], colors: [], indices: [] };
}

/** Gives every vertex added since `from` one color (`#rrggbb`, sRGB), stored linear. */
function paint(target: Builder, from: number, hex: string): void {
  const [r, g, b] = linearColor(hex);
  const count = target.positions.length / 3;
  for (let index = from; index < count; index += 1) target.colors.push(r, g, b, 1);
}

function finish(target: Builder): MeshData {
  const vertexCount = target.positions.length / 3;
  return {
    positions: Float32Array.from(target.positions),
    normals: Float32Array.from(target.normals),
    colors: Float32Array.from(target.colors),
    indices:
      vertexCount > 0xffff ? Uint32Array.from(target.indices) : Uint16Array.from(target.indices),
  };
}

type Axis = readonly [number, number, number];

/**
 * The faces of a box: the outward normal and two axes along the face whose cross product is
 * the normal, so that the corners below run counter clockwise seen from outside.
 */
const BOX_FACES: readonly { readonly normal: Axis; readonly u: Axis; readonly v: Axis }[] = [
  { normal: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1] },
  { normal: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { normal: [0, 1, 0], u: [0, 0, 1], v: [1, 0, 0] },
  { normal: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { normal: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { normal: [0, 0, -1], u: [0, 1, 0], v: [1, 0, 0] },
];
const CORNERS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

/** Pushes the unit normal of a planar quad, from its diagonals, once for each corner. */
function quadNormal(quad: readonly number[], out: number[]): void {
  const ax = (quad[6] ?? 0) - (quad[0] ?? 0);
  const ay = (quad[7] ?? 0) - (quad[1] ?? 0);
  const az = (quad[8] ?? 0) - (quad[2] ?? 0);
  const bx = (quad[9] ?? 0) - (quad[3] ?? 0);
  const by = (quad[10] ?? 0) - (quad[4] ?? 0);
  const bz = (quad[11] ?? 0) - (quad[5] ?? 0);
  const nx = ay * bz - az * by;
  const ny = az * bx - ax * bz;
  const nz = ax * by - ay * bx;
  const length = Math.hypot(nx, ny, nz) || 1;
  for (let corner = 0; corner < 4; corner += 1) out.push(nx / length, ny / length, nz / length);
}

/**
 * Adds one part: a box of its size with the top tapered, standing on its bottom middle, tilted
 * about X through that point, and moved to its place (the steps three's `BoxGeometry` took
 * before the migration, ADR 0010). Every face keeps its own four corners, so it shades flat.
 */
function addPart(target: Builder, part: Part): void {
  const [width, height, length] = part.size;
  const front = part.taper?.front ?? 0;
  const back = part.taper?.back ?? 0;
  const side = part.taper?.side ?? 0;
  const cos = Math.cos(part.tilt ?? 0);
  const sin = Math.sin(part.tilt ?? 0);
  const first = target.positions.length / 3;
  for (const face of BOX_FACES) {
    const base = target.positions.length / 3;
    const quad: number[] = [];
    for (const [su, sv] of CORNERS) {
      let x = ((face.normal[0] + su * face.u[0] + sv * face.v[0]) * width) / 2;
      let y = ((face.normal[1] + su * face.u[1] + sv * face.v[1]) * height) / 2;
      let z = ((face.normal[2] + su * face.u[2] + sv * face.v[2]) * length) / 2;
      if (y > 0) {
        x = x > 0 ? x - side : x + side;
        z = z > 0 ? z - front : z + back;
      }
      y += height / 2;
      // A turn about X (three's `rotateX`): positive lowers the front (+Z).
      const turnedY = y * cos - z * sin;
      const turnedZ = y * sin + z * cos;
      quad.push(x + part.at[0], turnedY + part.at[1], turnedZ + part.at[2]);
    }
    target.positions.push(...quad);
    quadNormal(quad, target.normals);
    target.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  paint(target, first, part.color);
}

/**
 * Adds a closed cylinder (three's `CylinderGeometry` with one height segment): its axis along
 * X, `width` long, centered on the origin. The ring starts at +Z and turns toward +Y, as three's
 * cylinder turned a quarter about Z did, so a hexagonal hub keeps its corners where they were.
 */
function addCylinder(
  target: Builder,
  radius: number,
  width: number,
  segments: number,
  hex: string,
): void {
  const first = target.positions.length / 3;
  const half = width / 2;
  // three's cylinder has Y as its axis; a quarter turn about Z maps (x, y, z) to (-y, x, z).
  const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number): number => {
    target.positions.push(-y, x, z);
    target.normals.push(-ny, nx, nz);
    return target.positions.length / 3 - 1;
  };
  // The side: one column of two vertices per step around, smooth normals, the seam doubled.
  const side: number[] = [];
  for (let step = 0; step <= segments; step += 1) {
    const theta = (step / segments) * Math.PI * 2;
    const sin = Math.sin(theta);
    const cos = Math.cos(theta);
    side.push(push(radius * sin, half, radius * cos, sin, 0, cos));
    side.push(push(radius * sin, -half, radius * cos, sin, 0, cos));
  }
  for (let step = 0; step < segments; step += 1) {
    const top = side[step * 2] ?? 0;
    const bottom = side[step * 2 + 1] ?? 0;
    const nextTop = side[step * 2 + 2] ?? 0;
    const nextBottom = side[step * 2 + 3] ?? 0;
    target.indices.push(top, bottom, nextTop, bottom, nextBottom, nextTop);
  }
  // The two caps: a fan around the middle of each end.
  for (const end of [1, -1] as const) {
    const center = push(0, end * half, 0, 0, end, 0);
    const ring: number[] = [];
    for (let step = 0; step <= segments; step += 1) {
      const theta = (step / segments) * Math.PI * 2;
      ring.push(push(radius * Math.sin(theta), end * half, radius * Math.cos(theta), 0, end, 0));
    }
    for (let step = 0; step < segments; step += 1) {
      const a = ring[step] ?? 0;
      const b = ring[step + 1] ?? 0;
      if (end === 1) target.indices.push(center, a, b);
      else target.indices.push(center, b, a);
    }
  }
  paint(target, first, hex);
}

/** A flare over each wheel of a vehicle whose body sits between its wheels. */
function fenders(shape: VehicleShape, color: string): readonly Part[] {
  const r = shape.wheelRadius;
  return wheelPlacements(shape).map((wheel) => ({
    size: [shape.wheelWidth + 0.06, 0.07, 2 * r + 0.14],
    at: [wheel.x, 2 * r + 0.02, wheel.z],
    color,
  }));
}

function plates(front: number, frontY: number, back: number, backY: number): readonly Part[] {
  return [
    { size: [0.42, 0.12, 0.03], at: [0, frontY, front], color: TRIM.plate },
    { size: [0.42, 0.12, 0.03], at: [0, backY, back], color: TRIM.plate },
  ];
}

function starterCar(body: string): readonly Part[] {
  const spec = VEHICLE_SPECS[1];
  return [
    {
      size: [1.58, 0.6, 3.9],
      at: [0, 0.22, 0],
      color: body,
      taper: { front: 0.18, back: 0.06, side: 0.04 },
    },
    {
      size: [1.42, 0.56, 2.05],
      at: [0, 0.82, -0.32],
      color: TRIM.glass,
      taper: { front: 0.62, back: 0.3, side: 0.12 },
    },
    { size: [1.22, 0.07, 1.18], at: [0, 1.37, -0.48], color: body },
    { size: [1.62, 0.2, 0.16], at: [0, 0.2, 1.9], color: TRIM.trim },
    { size: [1.62, 0.2, 0.16], at: [0, 0.2, -1.9], color: TRIM.trim },
    { size: [0.62, 0.1, 0.05], at: [0, 0.44, 1.9], color: TRIM.trim },
    ...pair({ size: [0.32, 0.12, 0.06], at: [0.52, 0.56, 1.83], color: TRIM.light }),
    ...pair({ size: [0.24, 0.16, 0.06], at: [0.58, 0.58, -1.93], color: TRIM.tail }),
    ...pair({ size: [0.16, 0.1, 0.1], at: [0.82, 0.86, 0.32], color: body }),
    ...plates(1.99, 0.24, -1.99, 0.42),
    ...fenders(spec, TRIM.trim),
  ];
}

function pickup(body: string): readonly Part[] {
  const spec = VEHICLE_SPECS[2];
  return [
    { size: [1.7, 0.62, 5.3], at: [0, 0.3, 0], color: body, taper: { front: 0.12, side: 0.03 } },
    {
      size: [1.62, 0.62, 1.8],
      at: [0, 0.92, 0.32],
      color: TRIM.glass,
      taper: { front: 0.48, back: 0.06, side: 0.12 },
    },
    { size: [1.4, 0.08, 1.28], at: [0, 1.53, 0.11], color: body },
    { size: [1.54, 0.03, 1.98], at: [0, 0.92, -1.62], color: TRIM.trim },
    ...pair({ size: [0.08, 0.4, 2.05], at: [0.81, 0.92, -1.62], color: body }),
    { size: [1.7, 0.4, 0.08], at: [0, 0.92, -0.6], color: body },
    { size: [1.7, 0.4, 0.08], at: [0, 0.92, -2.61], color: body },
    // The winch on the steel front bumper, its hook in brass.
    { size: [1.9, 0.26, 0.22], at: [0, 0.26, 2.68], color: TRIM.steel },
    { size: [0.62, 0.22, 0.26], at: [0, 0.4, 2.86], color: TRIM.dark },
    { size: [0.1, 0.16, 0.08], at: [0, 0.34, 3.02], color: TRIM.hook },
    { size: [0.9, 0.3, 0.05], at: [0, 0.52, 2.64], color: TRIM.trim },
    ...pair({ size: [0.34, 0.14, 0.06], at: [0.6, 0.7, 2.6], color: TRIM.light }),
    { size: [1.84, 0.18, 0.16], at: [0, 0.3, -2.68], color: TRIM.trim },
    ...pair({ size: [0.12, 0.3, 0.05], at: [0.86, 0.95, -2.64], color: TRIM.tail }),
    ...pair({ size: [0.18, 0.12, 0.12], at: [0.92, 1.02, 0.78], color: body }),
    ...plates(2.66, 0.34, -2.77, 0.3),
    ...fenders(spec, TRIM.trim),
  ];
}

/** The front of a truck: the cab over the front wheels, the apron, the bumper, the lights. */
function truckCab(body: string, front: number, cabLength: number, width: number): readonly Part[] {
  const middle = front - cabLength / 2;
  return [
    { size: [width, 0.9, cabLength], at: [0, 1.1, middle], color: body },
    {
      size: [width - 0.03, 0.8, cabLength - 0.1],
      at: [0, 2.0, middle - 0.02],
      color: TRIM.glass,
      taper: { front: 0.22, side: 0.06 },
    },
    { size: [width - 0.11, 0.12, cabLength - 0.4], at: [0, 2.8, middle - 0.12], color: body },
    { size: [width, 0.45, 0.5], at: [0, 0.68, front - 0.25], color: body },
    { size: [width + 0.05, 0.34, 0.2], at: [0, 0.38, front], color: TRIM.steel },
    { size: [1.3, 0.55, 0.05], at: [0, 1.15, front + 0.01], color: TRIM.trim },
    ...pair({
      size: [0.36, 0.18, 0.05],
      at: [width / 2 - 0.3, 0.82, front + 0.02],
      color: TRIM.light,
    }),
  ];
}

function heavyTruck(body: string): readonly Part[] {
  return [
    { size: [1.0, 0.32, 7.3], at: [0, 0.55, -0.1], color: TRIM.dark },
    ...truckCab(body, 3.75, 2.1, 2.38),
    { size: [2.3, 0.4, 0.4], at: [0, 0.7, 1.83], color: body },
    { size: [1.6, 0.08, 0.1], at: [0, 2.92, 3.3], color: TRIM.amber },
    ...pair({ size: [0.46, 0.5, 1.1], at: [0.8, 0.38, 0.95], color: TRIM.chrome }),
    { size: [2.5, 0.2, 4.7], at: [0, 1.05, -1.45], color: TRIM.wood },
    ...pair({ size: [0.08, 0.3, 4.7], at: [1.21, 1.25, -1.45], color: body }),
    { size: [2.4, 1.0, 0.1], at: [0, 1.25, 0.86], color: TRIM.steel },
    // The hydraulic winch behind the cab and the A frame its cable runs over.
    { size: [1.5, 0.55, 0.85], at: [0, 1.25, 0.2], color: TRIM.steel },
    { size: [1.1, 0.42, 0.42], at: [0, 1.8, 0.2], color: TRIM.dark },
    ...pair({ size: [0.16, 1.5, 0.16], at: [0.95, 1.25, -3.55], color: TRIM.steel, tilt: -0.3 }),
    { size: [2.06, 0.16, 0.16], at: [0, 2.6, -3.99], color: TRIM.steel },
    { size: [0.04, 1.3, 0.04], at: [0, 1.32, -4.07], color: TRIM.dark },
    { size: [0.12, 0.16, 0.08], at: [0, 1.16, -4.07], color: TRIM.hook },
    { size: [2.4, 0.2, 0.16], at: [0, 0.5, -3.72], color: TRIM.trim },
    ...pair({ size: [0.3, 0.14, 0.05], at: [1.0, 0.56, -3.81], color: TRIM.tail }),
  ];
}

function craneTruck(body: string): readonly Part[] {
  return [
    { size: [1.0, 0.35, 9.2], at: [0, 0.6, -0.1], color: TRIM.dark },
    ...truckCab(body, 4.75, 1.8, 2.45),
    { size: [2.55, 0.25, 7.0], at: [0, 1.15, -1.3], color: body },
    // The crane: turret, operator cab, the boom folded forward onto its rest, the hook block.
    { size: [1.7, 0.85, 1.7], at: [0, 1.4, -2.9], color: TRIM.crane },
    { size: [0.7, 0.55, 1.0], at: [0.85, 1.4, -1.75], color: TRIM.crane },
    {
      size: [0.66, 0.4, 0.95],
      at: [0.85, 1.95, -1.75],
      color: TRIM.glass,
      taper: { front: 0.2, side: 0.04 },
    },
    { size: [0.6, 0.6, 6.1], at: [0, 2.25, -0.35], color: TRIM.crane },
    { size: [0.2, 0.85, 0.2], at: [0, 1.4, 2.4], color: TRIM.steel },
    { size: [0.32, 0.4, 0.32], at: [0, 1.5, 1.6], color: TRIM.dark },
    { size: [0.12, 0.16, 0.06], at: [0, 1.34, 1.6], color: TRIM.hook },
    { size: [2.1, 0.75, 0.55], at: [0, 1.4, -4.15], color: TRIM.steel },
    ...pair({ size: [0.3, 0.32, 0.45], at: [1.12, 0.78, 0.9], color: TRIM.crane }),
    ...pair({ size: [0.3, 0.32, 0.45], at: [1.12, 0.78, -4.45], color: TRIM.crane }),
    { size: [2.45, 0.2, 0.16], at: [0, 0.55, -4.72], color: TRIM.trim },
    ...pair({ size: [0.3, 0.14, 0.05], at: [1.05, 0.62, -4.81], color: TRIM.tail }),
  ];
}

function towTruck(): readonly Part[] {
  const body = TRIM.towBody;
  return [
    { size: [1.0, 0.3, 6.4], at: [0, 0.5, -0.2], color: TRIM.dark },
    ...truckCab(body, 3.3, 1.9, 2.33),
    { size: [1.5, 0.14, 0.26], at: [0, 2.92, 2.3], color: TRIM.amber },
    ...pair({ size: [0.55, 0.75, 2.6], at: [0.89, 1.0, -1.0], color: body }),
    { size: [1.25, 0.15, 3.2], at: [0, 1.0, -1.3], color: TRIM.dark },
    // The boom rising to the back, its cable and hook, and the wheel lift that holds the car.
    { size: [0.34, 0.34, 4.0], at: [0, 1.6, -0.7], color: TRIM.amber, tilt: 0.31 },
    { size: [0.04, 1.4, 0.04], at: [0, 0.85, -2.62], color: TRIM.dark },
    { size: [0.14, 0.2, 0.08], at: [0, 0.7, -2.62], color: TRIM.hook },
    { size: [0.3, 0.18, 1.6], at: [0, 0.35, -3.3], color: TRIM.steel },
    { size: [1.7, 0.16, 0.24], at: [0, 0.33, -4.05], color: TRIM.steel },
    ...pair({ size: [0.24, 0.14, 0.05], at: [1.0, 0.62, -2.35], color: TRIM.tail }),
  ];
}

/** The vertex data of a vehicle body (or of the tow truck): every part in one mesh. */
export function vehicleBodyData(kind: ToolClass | 'tow'): MeshData {
  let parts: readonly Part[];
  if (kind === 'tow') parts = towTruck();
  else {
    const body = bodyColor(kind);
    parts = { 1: starterCar, 2: pickup, 3: heavyTruck, 4: craneTruck }[kind](body);
  }
  const target = builder();
  for (const part of parts) addPart(target, part);
  return finish(target);
}

/**
 * The vertex data of one wheel of radius 1 and width 1 on the X axis: a tire and a hub that
 * shows on both sides, so that one mesh serves the left and the right wheels. Scale it to the
 * wheel's size.
 */
export function wheelData(): MeshData {
  const target = builder();
  addCylinder(target, 1, 1, 12, TRIM.tire);
  addCylinder(target, 0.58, 1.06, 6, TRIM.hub);
  return finish(target);
}

/** A PlayCanvas mesh of vertex data on a graphics device. */
export function meshOf(device: GraphicsDevice, data: MeshData): Mesh {
  const mesh = new Mesh(device);
  mesh.setPositions(data.positions);
  mesh.setNormals(data.normals);
  mesh.setColors(data.colors, 4);
  mesh.setIndices(data.indices);
  mesh.update();
  return mesh;
}

const bodies = new Map<ToolClass | 'tow', SharedMesh>();

/** The body of a vehicle class (or of the tow truck): one merged mesh, built once per device. */
export function vehicleBodyMesh(kind: ToolClass | 'tow'): SharedMesh {
  let mesh = bodies.get(kind);
  if (mesh === undefined) {
    const data = vehicleBodyData(kind);
    mesh = new SharedMesh(`vehicle-body-${String(kind)}`, (device) => meshOf(device, data));
    bodies.set(kind, mesh);
  }
  return mesh;
}

let wheel: SharedMesh | undefined;

/** One wheel (see `wheelData`), built once per device and shared by every vehicle. */
export function wheelMesh(): SharedMesh {
  wheel ??= new SharedMesh('vehicle-wheel', (device) => meshOf(device, wheelData()));
  return wheel;
}

/** The shape of a vehicle class or of the tow truck. */
export function shapeOf(kind: ToolClass | 'tow'): VehicleShape {
  return kind === 'tow' ? TOW_TRUCK : VEHICLE_SPECS[kind];
}
