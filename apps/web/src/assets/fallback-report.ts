import { MODEL_SLOTS, modelSlotOf, type ModelSlotId } from './manifest.ts';

/**
 * Which model slots resolve to something other than their model: a slot whose file the asset
 * pipeline has not shipped (it still draws the primitive stand-in of its scene), or a shipped
 * file that failed to load (it draws nothing). A loading model never counts: it draws nothing
 * until it is placed, behind the loading screen at the start. The world logs the list in
 * development once it is ready (`scenes/WorldReadiness.tsx`), and a test keeps the slots the
 * world draws free of stand-ins (`fallback-report.test.ts`).
 */

export type StandInReason = 'unshipped' | 'failed';

/** Every slot of the manifest whose file is not shipped. */
export function unshippedSlots(ids: Iterable<ModelSlotId> = MODEL_SLOTS.map((slot) => slot.id)) {
  const missing: ModelSlotId[] = [];
  for (const id of ids) if (!modelSlotOf(id).available) missing.push(id);
  return missing;
}

const shown = new Map<ModelSlotId, StandInReason>();

/** Notes that a slot rendered without its model in this visit. */
export function noteStandIn(id: ModelSlotId, reason: StandInReason): void {
  if (shown.get(id) === reason) return;
  shown.set(id, reason);
  if (import.meta.env.DEV) {
    console.warn(
      reason === 'unshipped'
        ? `The model slot ${id} has no shipped file: its primitive stand-in is drawn.`
        : `The model of ${id} failed to load: nothing is drawn in its place.`,
    );
  }
}

/** The slots that rendered without their model in this visit, by reason. */
export function standInsShown(): ReadonlyMap<ModelSlotId, StandInReason> {
  return shown;
}
