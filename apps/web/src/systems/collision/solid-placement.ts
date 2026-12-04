import { MIN_SOLID_HEIGHT } from './solid-rules.ts';
import type { SolidShape } from './solid-shapes.ts';
import type { Terraces } from './terraces.ts';

/**
 * A solid shape of a model, put where one copy of the model stands (`solid-rules.ts` measures
 * the shape in the model's frame). The result describes a fixed Rapier collider in world
 * coordinates without naming Rapier, so it stays pure and testable; the scene layer creates the
 * collider (`scenes/world/solid-colliders.ts`).
 */

/** Where a copy stands: its base, its turn about +Y, its scale, and a stretch along its own Z. */
export interface SolidPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Radians about +Y, as the instancing and the town layout turn models. */
  readonly yaw: number;
  readonly scale: number;
  /** An extra scale along the model's Z, for a fence panel stretched to its length. */
  readonly stretch?: number;
}

export type WorldSolid =
  | {
      readonly kind: 'cylinder';
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly halfHeight: number;
      readonly radius: number;
    }
  | {
      readonly kind: 'capsule';
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly halfHeight: number;
      readonly radius: number;
    }
  | {
      readonly kind: 'cuboid';
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly halfX: number;
      readonly halfY: number;
      readonly halfZ: number;
      /** Radians about +Y. */
      readonly yaw: number;
    }
  | {
      readonly kind: 'hull';
      /** x, y, z per point, in the world. */
      readonly points: Float32Array;
    };

/** The thinnest a box gets: thin rails stay thick enough for a fast vehicle to meet them. */
export const MIN_HALF_THICKNESS = 0.1;

/** A point of the model's ground plane, scaled and turned into the world. */
function turn(pose: SolidPose, x: number, z: number): { readonly x: number; readonly z: number } {
  const sx = x * pose.scale;
  const sz = z * pose.scale * (pose.stretch ?? 1);
  const cos = Math.cos(pose.yaw);
  const sin = Math.sin(pose.yaw);
  return { x: pose.x + sx * cos + sz * sin, z: pose.z - sx * sin + sz * cos };
}

/**
 * The collider of one copy, or undefined for a copy too low to collide (a pebble, a stone
 * line): those are stepped and driven over.
 */
export function placeSolid(shape: SolidShape, pose: SolidPose): WorldSolid | undefined {
  const bottom = pose.y + shape.bottom * pose.scale;
  const top = pose.y + shape.top * pose.scale;
  if (top - bottom < MIN_SOLID_HEIGHT) return undefined;
  const halfHeight = (top - bottom) / 2;
  switch (shape.kind) {
    case 'cylinder': {
      const center = turn(pose, shape.x, shape.z);
      return {
        kind: 'cylinder',
        x: center.x,
        y: bottom + halfHeight,
        z: center.z,
        halfHeight,
        radius: shape.radius * pose.scale,
      };
    }
    case 'box': {
      const center = turn(pose, (shape.minX + shape.maxX) / 2, (shape.minZ + shape.maxZ) / 2);
      return {
        kind: 'cuboid',
        x: center.x,
        y: bottom + halfHeight,
        z: center.z,
        halfX: Math.max(MIN_HALF_THICKNESS, ((shape.maxX - shape.minX) / 2) * pose.scale),
        halfY: halfHeight,
        halfZ: Math.max(
          MIN_HALF_THICKNESS,
          ((shape.maxZ - shape.minZ) / 2) * pose.scale * (pose.stretch ?? 1),
        ),
        yaw: pose.yaw,
      };
    }
    case 'hull': {
      const points = new Float32Array(shape.points.length);
      for (let at = 0; at + 2 < shape.points.length; at += 3) {
        const ground = turn(pose, shape.points[at] ?? 0, shape.points[at + 2] ?? 0);
        points[at] = ground.x;
        points[at + 1] = pose.y + (shape.points[at + 1] ?? 0) * pose.scale;
        points[at + 2] = ground.z;
      }
      return { kind: 'hull', points };
    }
  }
}

/** One collider of a building's terraces in the world. */
export interface PlacedTerrace {
  readonly solid: WorldSolid;
  /** A wall, a floor, a vehicle ramp, or a stair wedge: the collision groups follow it. */
  readonly part: 'wall' | 'floor' | 'ramp' | 'stair';
}

/**
 * The colliders of a building's terraces (`terraces.ts`) where the building stands: a box per
 * terrace, turned with the building, and a wedge per ramp and stair. Every box collides, however low:
 * a step is a step.
 */
export function placeTerraces(terraces: Terraces, pose: SolidPose): PlacedTerrace[] {
  const placed: PlacedTerrace[] = [];
  for (const box of terraces.boxes) {
    const center = turn(pose, (box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2);
    const bottom = pose.y + box.bottom * pose.scale;
    const top = pose.y + box.top * pose.scale;
    const halfHeight = (top - bottom) / 2;
    if (halfHeight <= 0) continue;
    placed.push({
      part: box.wall ? 'wall' : 'floor',
      solid: {
        kind: 'cuboid',
        x: center.x,
        y: bottom + halfHeight,
        z: center.z,
        halfX: ((box.maxX - box.minX) / 2) * pose.scale,
        halfY: halfHeight,
        halfZ: ((box.maxZ - box.minZ) / 2) * pose.scale * (pose.stretch ?? 1),
        yaw: pose.yaw,
      },
    });
  }
  const wedges = [
    ...terraces.ramps.map((wedge) => ({ part: 'ramp' as const, wedge })),
    ...terraces.stairs.map((wedge) => ({ part: 'stair' as const, wedge })),
  ];
  for (const { part, wedge } of wedges) {
    const points = new Float32Array(wedge.points.length);
    for (let at = 0; at + 2 < wedge.points.length; at += 3) {
      const ground = turn(pose, wedge.points[at] ?? 0, wedge.points[at + 2] ?? 0);
      points[at] = ground.x;
      points[at + 1] = pose.y + (wedge.points[at + 1] ?? 0) * pose.scale;
      points[at + 2] = ground.z;
    }
    placed.push({ part, solid: { kind: 'hull', points } });
  }
  return placed;
}

/** A character standing at a place: a capsule from the feet to the top of the head. */
export const CHARACTER_HEIGHT = 1.75;
export const CHARACTER_RADIUS = 0.32;

export function characterSolid(x: number, y: number, z: number, scale: number): WorldSolid {
  const height = CHARACTER_HEIGHT * scale;
  const radius = Math.min(CHARACTER_RADIUS * scale, height / 2);
  return {
    kind: 'capsule',
    x,
    y: y + height / 2,
    z,
    halfHeight: Math.max(0, height / 2 - radius),
    radius,
  };
}

/** The ground point at the middle of a world solid, for the reach tests of the streaming. */
export function solidCenter(solid: WorldSolid): { readonly x: number; readonly z: number } {
  if (solid.kind !== 'hull') return { x: solid.x, z: solid.z };
  let x = 0;
  let z = 0;
  const count = solid.points.length / 3;
  for (let at = 0; at + 2 < solid.points.length; at += 3) {
    x += solid.points[at] ?? 0;
    z += solid.points[at + 2] ?? 0;
  }
  return count === 0 ? { x: 0, z: 0 } : { x: x / count, z: z / count };
}
