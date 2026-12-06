/**
 * Where a footpath meets each building it leads to (presentation only, off chain): the foot of
 * the front steps, or the threshold of a building that has none, in the model's own frame
 * (meters, X across its front, +Z out of its front, as the shipped file stands). A path starts
 * exactly there, centered on it: never short of the steps, never under them or under a porch,
 * an apron, or a slab. The lots' footpaths (`roadside-lots.ts`) and Town's paths from the square
 * (`town-models.ts`) read these; `footpaths.test.ts` measures every one against the shipped
 * model, as the farthest point of the model below head height across the path's width.
 */

export interface Entrance {
  /** The middle of the steps or the door, across the front. */
  readonly x: number;
  /** The foot of the steps or the threshold: how far out of the model's origin a path starts. */
  readonly z: number;
}

/** The buildings that a footpath leads to. */
export type EntranceModel =
  'house-1' | 'house-2' | 'house-3' | 'house-4' | 'scrap-shop' | 'workshop-garage' | 'museum';

export const BUILDING_ENTRANCES: Readonly<Record<EntranceModel, Entrance>> = {
  // The cottage: three timber steps up to the porch, 1.6 m wide.
  'house-1': { x: 0.02, z: 4.57 },
  // The two-story house: two stone steps between the flower pots and the barrel.
  'house-2': { x: 0, z: 3.27 },
  // The corner house: the long step along its shop front.
  'house-3': { x: 0, z: 4.77 },
  // The wooden house on posts: the open stringer stairs, its lowest tread.
  'house-4': { x: 0.035, z: 4.08 },
  // The merchant's shop: the foot of its front wall under the awning.
  'scrap-shop': { x: 0, z: 3.18 },
  // The workshop: the front edge of the concrete apron before the garage door.
  'workshop-garage': { x: 0, z: 4.47 },
  // The museum: the foot of its front steps.
  museum: { x: 0, z: 7.52 },
};

/** The entrance of a model, or undefined for one no footpath leads to. */
export function entranceOf(model: string): Entrance | undefined {
  return Object.hasOwn(BUILDING_ENTRANCES, model)
    ? BUILDING_ENTRANCES[model as EntranceModel]
    : undefined;
}
