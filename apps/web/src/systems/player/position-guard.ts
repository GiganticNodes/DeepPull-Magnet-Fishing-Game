import type { RegionBounds, Pose } from '../world-layout.ts';
import { TERRAIN_BOUNDS } from '../terrain/ground.ts';
import type { FirmGround } from './walk-rescue.ts';

/**
 * Keeps the player on foot inside the world (bug 149). A pose that turned into NaN or infinity
 * (a bad spawn request, a broken step) or that left the land altogether puts the camera at a
 * place where nothing is drawn, and the world looked blank. The rig checks the body against
 * `inWorld` every step and frame, and when it fails stands the player up again at the nearest
 * safe spawn (`recoveryPose`): the last firm ground it walked on, else the spawn of its area.
 * Spawn requests are checked too (`saneSpawn`). Pure; presentation only.
 */

/** Nothing of the world lies this far down: far below every lakebed and the terrain, meters. */
export const WORLD_FLOOR_METERS = -200;
/** Nothing of the world lies this high: far above the rim mountains and any jump, meters. */
export const WORLD_CEILING_METERS = 1_000;
/** How far past the terrain's edge a body may still stand, meters. */
export const WORLD_EDGE_MARGIN_METERS = 50;

/** A point of the world, maybe with a height. */
export interface WorldPoint {
  readonly x: number;
  readonly y?: number;
  readonly z: number;
}

/**
 * True when `point` is a real place of the world: finite, over the land (`bounds` plus
 * `WORLD_EDGE_MARGIN_METERS`), and between the floor and the ceiling of the world when it has a
 * height.
 */
export function inWorld(point: WorldPoint, bounds: RegionBounds = TERRAIN_BOUNDS): boolean {
  const { x, y, z } = point;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  if (y !== undefined && !(y >= WORLD_FLOOR_METERS && y <= WORLD_CEILING_METERS)) return false;
  return (
    x >= bounds.minX - WORLD_EDGE_MARGIN_METERS &&
    x <= bounds.maxX + WORLD_EDGE_MARGIN_METERS &&
    z >= bounds.minZ - WORLD_EDGE_MARGIN_METERS &&
    z <= bounds.maxZ + WORLD_EDGE_MARGIN_METERS
  );
}

/** A pose to stand up at, with the height of the surface there when it is known. */
export interface StandPose extends Pose {
  readonly y?: number;
}

/**
 * The pose to stand up at: `requested` when it is a real pose of the world, else `fallback`
 * (the spawn of the area). A heading that is not finite turns to the fallback's.
 */
export function saneSpawn(requested: StandPose | undefined, fallback: Pose): StandPose {
  if (requested === undefined || !inWorld(requested)) return fallback;
  if (Number.isFinite(requested.heading)) return requested;
  return { ...requested, heading: fallback.heading };
}

/**
 * Where a player whose pose went bad stands up again: the last firm ground it walked on when that
 * is known and real, facing `heading` (or the spawn's heading when that is not finite), else the
 * spawn of its area.
 */
export function recoveryPose(firm: FirmGround, heading: number, spawn: Pose): StandPose {
  const facing = Number.isFinite(heading) ? heading : spawn.heading;
  if (firm.known && inWorld(firm)) return { x: firm.x, y: firm.y, z: firm.z, heading: facing };
  return spawn;
}
