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
 *
 * Empty since 2026-12-12: every item of that block has shipped. The set stays as the one place a
 * future item without art is declared, so the asset tests keep telling a planned gap from a
 * missing file.
 */
export const AWAITING_ART_CODES: ReadonlySet<number> = new Set<number>();

/** The model slots of `AWAITING_ART_CODES`. */
export const AWAITING_ART_SLOTS: ReadonlySet<ModelSlotId> = new Set(
  [...AWAITING_ART_CODES].map((code) => catalogModelId(code)),
);
