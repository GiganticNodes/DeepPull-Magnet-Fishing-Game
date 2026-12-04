import { areaAt, type Place } from '../world-layout.ts';
import type { WorldArea, WorldMode } from '../world-sync.ts';

/**
 * Where the music and ambience of the world come from: the place the player actually stands
 * in, on foot or at the wheel, and the road between places. A presentation choice only: the
 * chain's place (`WorldArea` of the world store) still decides the counters, the fishing, and
 * the sounds of a cast. A player who walks out of Town hears the open road; one who got out of
 * the vehicle inside a lake area hears that lake. Pure.
 */

/** A thing that may be in the world: the walking player or the vehicle. */
export interface Presence extends Place {
  readonly present: boolean;
}

/**
 * The area whose soundscape plays.
 *
 * @param chainArea Where the world store puts the player, by the chain.
 * @param mode On foot or at the wheel.
 * @param player The player on foot, present while walking.
 * @param vehicle The vehicle, present while it is in the world.
 * @returns The place at the position that counts, `road` between places, or `chainArea` while
 *   nothing is in the world yet (no WebGL, still loading).
 */
export function heardArea(
  chainArea: WorldArea,
  mode: WorldMode,
  player: Presence,
  vehicle: Presence,
): WorldArea {
  const at = mode === 'onFoot' && player.present ? player : vehicle.present ? vehicle : undefined;
  if (at === undefined) return chainArea;
  return areaAt(at.x, at.z) ?? 'road';
}
