import { LOCATIONS, type LocationId } from '@deeppull/game-data';

/**
 * The hint shown when the walk stops at the closed area of a place the player has not traveled
 * to (`walk-bounds.ts`): a short line that says why, so the edge is never a silent invisible
 * wall. It shows for a few seconds and not again for the same place until a while has passed,
 * however long the player keeps pressing against the edge. Public layout only; presentation.
 */

/** How long the hint stays up, in milliseconds. */
export const EDGE_HINT_SHOW_MS = 4_000;
/** The hint for the same place shows again no sooner than this after it last showed. */
export const EDGE_HINT_COOLDOWN_MS = 15_000;
/** A longer hint (a counter that stays shut, `counter-access.ts`) stays up this long. */
export const COUNTER_HINT_SHOW_MS = 6_500;

export interface EdgeHint {
  readonly place: LocationId;
  readonly text: string;
  /** When it showed, in the clock of `noteClosedEdge` (milliseconds). */
  readonly shownAt: number;
  /** How long it stays up, in milliseconds. Default: `EDGE_HINT_SHOW_MS`. */
  readonly holdMs?: number;
}

/** What the hint says at the edge of a place. */
export function edgeHintText(place: LocationId): string {
  const name = LOCATIONS.find((location) => location.id === place)?.name ?? 'there';
  return place === 0
    ? `Travel to ${name} from the map to shop there.`
    : `Travel to ${name} from the map to fish there.`;
}

/**
 * The hint after the walk met the closed edge of `place` at `now`: a new hint, or `current`
 * when the one up now already says it or the same place showed too recently.
 */
export function nextEdgeHint(
  current: EdgeHint | undefined,
  last: ReadonlyMap<LocationId, number>,
  place: LocationId,
  now: number,
): EdgeHint | undefined {
  if (current?.place === place && now - current.shownAt < EDGE_HINT_SHOW_MS) return current;
  const shownBefore = last.get(place);
  if (shownBefore !== undefined && now - shownBefore < EDGE_HINT_COOLDOWN_MS) return current;
  return { place, text: edgeHintText(place), shownAt: now };
}
