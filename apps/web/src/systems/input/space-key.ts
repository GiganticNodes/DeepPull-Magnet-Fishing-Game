import type { WaterMode } from '../player/water-state.ts';

/**
 * What a press of Space means (the throw binding: Space, the right bumper, the touch throw
 * button), by priority:
 *
 * 1. Fishing: only while the player fishes, it winds up and throws
 *    (`scenes/fishing/FishingRig.tsx`). The fish prompt at a shore never takes it: T starts
 *    fishing there, and Space still jumps (bug 137).
 * 2. The vehicle: at the wheel it holds the brakes on (`systems/driving/handling.ts`).
 * 3. Climbing out: in the water at a ledge within reach it pulls the player out, as E does.
 * 4. In water deeper than the hips (`deep`) or swimming: a stroke. A swimmer kicks up and glides
 *    a little; a player standing chest deep pushes off the bed in a low hop. Never nothing.
 * 5. The jump on foot (`systems/player/jump.ts`): on dry land, in the shallows, and wading up to
 *    the hips, where the feet stand on the bed.
 *
 * A panel over the world, a conversation at a counter, getting in or out of the vehicle, and a
 * climb out of the water under way keep it for themselves: the press does nothing in the
 * world. Pure.
 */

export type SpaceAction = 'fishing' | 'brake' | 'climb' | 'stroke' | 'jump' | 'none';

/** What decides what Space does now. */
export interface SpaceContext {
  /** True while the player is at the wheel of the vehicle. */
  readonly driving: boolean;
  /** True while the player fishes (the fishing focus). */
  readonly fishing: boolean;
  /** True while the player walks or swims (on foot in an area, not fishing). */
  readonly onFoot: boolean;
  /** True while a panel covers the world, or the player talks at a counter or boards. */
  readonly busy: boolean;
  /** How deep the player is in water (`systems/player/water-state.ts`). */
  readonly water: WaterMode;
  /** True while the player climbs out of the water. */
  readonly climbing: boolean;
  /** True while a ledge in front of the player in the water can be climbed. */
  readonly canClimb: boolean;
}

/** True in water where the feet no longer push the body up: deeper than the hips, or afloat. */
export function strokeWater(water: WaterMode): boolean {
  return water === 'deep' || water === 'swim';
}

/** What a press of Space does in `context`. */
export function spaceAction(context: SpaceContext): SpaceAction {
  if (context.fishing) return 'fishing';
  if (context.driving) return context.busy ? 'none' : 'brake';
  if (!context.onFoot || context.busy || context.climbing) return 'none';
  if (context.canClimb) return 'climb';
  if (strokeWater(context.water)) return 'stroke';
  return 'jump';
}
