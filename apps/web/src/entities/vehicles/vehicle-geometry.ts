import type { ToolClass } from '@deeppull/game-data';
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { WORLD_COLORS } from '../../scenes/shared/materials.ts';
import {
  TOW_TRUCK,
  VEHICLE_SPECS,
  wheelPlacements,
  type VehicleShape,
} from '../../systems/driving/vehicle-specs.ts';

/**
 * The placeholder vehicles (open world plan ruling 6): low poly bodies built from a few
 * tapered boxes in the shared palette, merged into one geometry with vertex colors, so that a
 * vehicle costs one draw call and its wheels one more (ADR 0003). They are sized like the real
 * vehicles of `vehicle-specs.ts` and face +Z with the origin at the base center, as the models
 * of the asset batches will. Geometries are built once per visit and shared.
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

function paint(geometry: BufferGeometry, hex: string): void {
  const color = new Color(hex);
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    colors[index * 3] = color.r;
    colors[index * 3 + 1] = color.g;
    colors[index * 3 + 2] = color.b;
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.deleteAttribute('uv');
}

function partGeometry(part: Part): BufferGeometry {
  const [width, height, length] = part.size;
  const box = new BoxGeometry(width, height, length);
  const position = box.getAttribute('position');
  const front = part.taper?.front ?? 0;
  const back = part.taper?.back ?? 0;
  const side = part.taper?.side ?? 0;
  for (let index = 0; index < position.count; index += 1) {
    if (position.getY(index) <= 0) continue;
    const x = position.getX(index);
    const z = position.getZ(index);
    position.setX(index, x > 0 ? x - side : x + side);
    position.setZ(index, z > 0 ? z - front : z + back);
  }
  box.translate(0, height / 2, 0);
  if (part.tilt !== undefined) box.rotateX(part.tilt);
  box.translate(part.at[0], part.at[1], part.at[2]);
  box.computeVertexNormals();
  paint(box, part.color);
  return box;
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

function merge(parts: readonly Part[]): BufferGeometry {
  const geometries = parts.map(partGeometry);
  const merged = mergeGeometries(geometries);
  for (const geometry of geometries) geometry.dispose();
  merged.computeBoundingSphere();
  return merged;
}

const bodies = new Map<ToolClass | 'tow', BufferGeometry>();

/** The body of a vehicle class (or of the tow truck): one merged geometry, built once. */
export function vehicleBodyGeometry(kind: ToolClass | 'tow'): BufferGeometry {
  let geometry = bodies.get(kind);
  if (geometry === undefined) {
    if (kind === 'tow') geometry = merge(towTruck());
    else {
      const body = bodyColor(kind);
      const parts = { 1: starterCar, 2: pickup, 3: heavyTruck, 4: craneTruck }[kind](body);
      geometry = merge(parts);
    }
    bodies.set(kind, geometry);
  }
  return geometry;
}

let wheel: BufferGeometry | undefined;

/**
 * One wheel of radius 1 and width 1 on the X axis: a tire and a hub that shows on both sides,
 * so that one geometry serves the left and the right wheels. Scale it to the wheel's size.
 */
export function wheelGeometry(): BufferGeometry {
  if (wheel === undefined) {
    const tire = new CylinderGeometry(1, 1, 1, 12).rotateZ(Math.PI / 2);
    paint(tire, TRIM.tire);
    const hub = new CylinderGeometry(0.58, 0.58, 1.06, 6).rotateZ(Math.PI / 2);
    paint(hub, TRIM.hub);
    wheel = mergeGeometries([tire, hub]);
    tire.dispose();
    hub.dispose();
  }
  return wheel;
}

/** The shape of a vehicle class or of the tow truck. */
export function shapeOf(kind: ToolClass | 'tow'): VehicleShape {
  return kind === 'tow' ? TOW_TRUCK : VEHICLE_SPECS[kind];
}
