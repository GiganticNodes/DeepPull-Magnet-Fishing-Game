/**
 * What a press of Space means (the throw binding: Space, the right bumper, the touch throw
 * button), by priority:
 *
 * 1. Fishing: while fishing it winds up and throws (`scenes/fishing/FishingRig.tsx`), and at a
 *    lake's own fishing spot it starts fishing as the fish key (T) does (`spot-throw.ts`).
 * 2. The vehicle: at the wheel it holds the brakes on (`systems/driving/handling.ts`).
 * 3. Climbing out: in the water at a ledge within reach it pulls the swimmer out, as E does.
 * 4. The jump on foot (`systems/player/jump.ts`), on dry land or in shallow water.
 *
 * A panel over the world, a conversation at a counter, and getting in or out of the vehicle
 * keep it for themselves: the press does nothing in the world. Pure.
 */

export type SpaceAction = 'fishing' | 'brake' | 'climb' | 'jump' | 'none';

/** What decides what Space does now. */
export interface SpaceContext {
  /** True while the player is at the wheel of the vehicle. */
  readonly driving: boolean;
  /** True while the player fishes (the fishing focus). */
  readonly fishing: boolean;
  /** True at a lake's own fishing spot (its jetty or dock, `systems/fishing/shore-watch.ts`). */
  readonly atSpot: boolean;
  /** True while the player walks or swims (on foot in an area, not fishing). */
  readonly onFoot: boolean;
  /** True while a panel covers the world, or the player talks at a counter or boards. */
  readonly busy: boolean;
  /** True in water deeper than the shallows (wading, deep wading, swimming, climbing out). */
  readonly inWater: boolean;
  /** True while a ledge in front of the player in the water can be climbed. */
  readonly canClimb: boolean;
}

/** What a press of Space does in `context`. */
export function spaceAction(context: SpaceContext): SpaceAction {
  if (context.fishing) return 'fishing';
  if (context.driving) return context.busy ? 'none' : 'brake';
  if (!context.onFoot || context.busy) return 'none';
  if (context.atSpot && !context.inWater) return 'fishing';
  if (context.canClimb) return 'climb';
  if (context.inWater) return 'none';
  return 'jump';
}
