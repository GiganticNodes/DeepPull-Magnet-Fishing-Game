import { catalogModelId, type ModelSlotId } from './manifest.ts';

/**
 * Catalog codes whose model and thumbnail the asset pipeline has not produced yet: the direct
 * items of the second code block (ADR 0022). Until a file ships, the game draws nothing in the
 * item's place (no stand-in is shipped): an empty magnet on the hook, an empty place in its
 * museum case, and the set icon instead of a thumbnail in the lists, while every text names the
 * item from `@deeppull/game-data`.
 *
 * Remove a code as soon as the pipeline ships its model and its thumbnail: the asset tests fail
 * while a code listed here has its file, and while a code not listed here lacks one.
 */
export const AWAITING_ART_CODES: ReadonlySet<number> = new Set([
  62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85,
  86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100,
]);

/** The model slots of `AWAITING_ART_CODES`. */
export const AWAITING_ART_SLOTS: ReadonlySet<ModelSlotId> = new Set(
  [...AWAITING_ART_CODES].map((code) => catalogModelId(code)),
);
