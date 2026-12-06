import type { ToolClass } from '@deeppull/game-data';

import { VEHICLE_SPECS } from '../driving/vehicle-specs.ts';
import type { StickerDesign } from './cosmetic-looks.ts';

/**
 * Where an equipped sticker sits on each vehicle (PRD 8.18): one on each side, on the flat panel
 * of the driver's door and the matching panel on the passenger side (the crane truck has no
 * door: its cab side). The spots were measured on the shipped models, which stand with their
 * front along +Z and the driver's door on +X; `sticker-spots.test.ts` checks every spot against
 * the files. A sticker is a quad standing `STICKER_OFFSET` off the panel, hung under the node that
 * draws the panel at its finest level of detail, so it turns with the door, and hides with that
 * level when the vehicle is drawn coarser far away (the coarse levels sit a little in or out of
 * the panel, and a decal over them could flicker).
 */

/** How far a sticker stands off its panel, in meters: no depth fighting, no visible gap. */
export const STICKER_OFFSET = 0.004;

export interface StickerSpot {
  /** Center of the driver's side sticker on the panel, in the model frame (meters). */
  readonly center: readonly [number, number, number];
  /** The largest sticker that fits the panel, in meters. */
  readonly width: number;
  readonly height: number;
  /** The node that draws the driver's side panel at the finest level (`door_driver_LOD0`). */
  readonly driverNode: string;
  /** The node that draws the passenger side panel at the finest level. */
  readonly passengerNode: string;
}

/** The sticker spots by vehicle model slot. */
export const STICKER_SPOTS: Readonly<Record<string, StickerSpot>> = {
  // Lower door panel, between the sill and the trim line.
  'starter-car': {
    center: [0.852, 0.88, 0.2],
    width: 0.28,
    height: 0.2,
    driverNode: 'door_driver_LOD0',
    passengerNode: 'body_LOD0',
  },
  // Door panel above the side molding, below the raised belt strip.
  pickup: {
    center: [0.9041, 0.915, 0.33],
    width: 0.32,
    height: 0.2,
    driverNode: 'door_driver_LOD0',
    passengerNode: 'pickup-with-winch_LOD0',
  },
  // Cab door, the flat panel above the molding.
  'heavy-truck': {
    center: [1.0395, 1.58, 2.61],
    width: 0.42,
    height: 0.28,
    driverNode: 'door_driver_LOD0',
    passengerNode: 'heavy-truck-with-hydraulic-winch_LOD0',
  },
  // Carrier cab side below the window.
  'crane-truck': {
    center: [1.1635, 1.6, 3.55],
    width: 0.42,
    height: 0.28,
    driverNode: 'body_LOD0',
    passengerNode: 'body_LOD0',
  },
};

/** The sticker spot of a vehicle class. */
export function stickerSpotOf(vehicleClass: ToolClass): StickerSpot | undefined {
  return STICKER_SPOTS[VEHICLE_SPECS[vehicleClass].slot];
}

/** One link of a node chain below a model's root: its rest translation and uniform scale. */
export interface ChainLink {
  readonly translation: readonly [number, number, number];
  readonly scale: number;
}

/**
 * A point of the model frame in the frame of the node at the end of `chain` (the root's child
 * first). The links of the vehicle models carry no rest rotation (the door turns on its hinge
 * from an unrotated rest), so only translation and scale are undone.
 */
export function toNodeFrame(
  point: readonly [number, number, number],
  chain: readonly ChainLink[],
): [number, number, number] {
  let [x, y, z] = point;
  for (const link of chain) {
    x = (x - link.translation[0]) / link.scale;
    y = (y - link.translation[1]) / link.scale;
    z = (z - link.translation[2]) / link.scale;
  }
  return [x, y, z];
}

/** The product of the chain's scales: a length in the model frame over it is one in the node's. */
export function chainScale(chain: readonly ChainLink[]): number {
  return chain.reduce((product, link) => product * link.scale, 1);
}

/** The size of a design on a spot: as large as fits, at the design's own aspect. */
export function stickerSize(
  spot: StickerSpot,
  design: StickerDesign,
): { width: number; height: number } {
  const height = Math.min(spot.height, spot.width / design.aspect);
  return { width: height * design.aspect, height };
}

/** The quad of one sticker, in the model frame (meters). */
export interface StickerQuad {
  /** 4 corners: bottom left, bottom right, top right, top left as seen from outside. */
  readonly positions: number[];
  readonly normals: number[];
  readonly tangents: number[];
  readonly uvs: number[];
  readonly indices: number[];
}

/**
 * The sticker quad of `design` on the driver's side (`side` 1, +X) or the passenger side (-1),
 * standing `STICKER_OFFSET` off the panel and facing out. Upright, read from outside: the right
 * of the picture is `up x normal`. Texture rows run from the top of the sheet (v = 1 - layout v,
 * as the models' own textures are sampled).
 */
export function stickerQuad(spot: StickerSpot, design: StickerDesign, side: 1 | -1): StickerQuad {
  const { width, height } = stickerSize(spot, design);
  const x = side * (Math.abs(spot.center[0]) + STICKER_OFFSET);
  const [, cy, cz] = spot.center;
  // Right of the picture along the panel: up (0, 1, 0) x normal (side, 0, 0) = (0, 0, -side).
  const rz = -side;
  const halfW = width / 2;
  const halfH = height / 2;
  const [u0, v0, u1, v1] = design.uv;
  const corners = [
    [cz - rz * halfW, cy - halfH, u0, 1 - v0],
    [cz + rz * halfW, cy - halfH, u1, 1 - v0],
    [cz + rz * halfW, cy + halfH, u1, 1 - v1],
    [cz - rz * halfW, cy + halfH, u0, 1 - v1],
  ] as const;
  const positions: number[] = [];
  const normals: number[] = [];
  const tangents: number[] = [];
  const uvs: number[] = [];
  for (const [z, y, u, v] of corners) {
    positions.push(x, y, z);
    normals.push(side, 0, 0);
    tangents.push(0, 0, rz, 1);
    uvs.push(u, v);
  }
  // Counterclockwise seen from outside: bottom left, bottom right, top right, then top left.
  return { positions, normals, tangents, uvs, indices: [0, 1, 2, 0, 2, 3] };
}
