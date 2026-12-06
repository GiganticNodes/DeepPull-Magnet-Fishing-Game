import type { Pose } from '../../systems/world-layout.ts';

/**
 * Where the player on foot is, for the frame loops of other parts of the world (characters that
 * turn to the player, a camera, a debug readout). The on foot rig writes it every frame; readers
 * only read it, inside their own frame loops. A presentation value: it never reaches the chain.
 */
export interface PlayerState {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** True while the player walks: on foot in Town or at a lake. */
  onFoot: boolean;
  /** Walking speed now, in meters per second. */
  speed: number;
}

export const playerState: PlayerState = { x: 0, y: 0, z: 0, heading: 0, onFoot: false, speed: 0 };

/**
 * Where the player stands up: a pose, and the height of the surface there when the asker found
 * it (a bridge deck, a slab); without one, the terrain's height.
 */
export interface SpawnPose extends Pose {
  readonly y?: number;
}

let requestedSpawn: SpawnPose | undefined;

/**
 * Asks the on foot rig to put the player at `pose` the next time the player stands up, for
 * example beside the vehicle the driving system just parked. Without a request, the player
 * stands up at the spawn of the area.
 */
export function requestSpawn(pose: SpawnPose): void {
  requestedSpawn = pose;
}

/** Takes the pending spawn request, once. */
export function takeSpawnRequest(): SpawnPose | undefined {
  const pose = requestedSpawn;
  requestedSpawn = undefined;
  return pose;
}

let standAgain = false;

/**
 * Asks the on foot rig to stand the player up again where it walks, at the pending spawn request
 * (`requestSpawn`), without leaving its feet for the vehicle first: a parked vehicle would
 * otherwise be taken for a frame. For the debug jump; a no op while the player drives.
 */
export function requestStandAgain(): void {
  standAgain = true;
}

/** Takes the pending stand again request, once. */
export function takeStandAgain(): boolean {
  const asked = standAgain;
  standAgain = false;
  return asked;
}
