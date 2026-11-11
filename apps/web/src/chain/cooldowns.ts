import { CELL_COOLDOWN_SECONDS } from '@deeppull/game-data';

/**
 * Cell cooldowns from public `Cast` events (PRD 5.2). A cell is murky for 15 minutes after any
 * cast on its lakebed. Who cast where and when is public; what came up is not, and nothing
 * here knows it.
 */

/** One cast at a cell, as a `Cast` event and its block tell it. */
export interface CastSighting {
  readonly cell: number;
  /** Timestamp of the block that holds the cast, in seconds. */
  readonly at: number;
}

/** The time of the last cast at every cell that was sighted. */
export function lastCastTimes(sightings: readonly CastSighting[]): Map<number, number> {
  const times = new Map<number, number>();
  for (const { cell, at } of sightings) {
    if (at > (times.get(cell) ?? Number.NEGATIVE_INFINITY)) times.set(cell, at);
  }
  return times;
}

/** Blocks a search for cooling cells looks back beyond the cooldown, to be safe. */
const WINDOW_MARGIN_BLOCKS = 5;

/**
 * How many blocks back a cast can still matter. Blocks are never closer together than
 * `minBlockSeconds`, so this many blocks always cover the whole cooldown.
 */
export function cooldownWindowBlocks(minBlockSeconds: number): number {
  return Math.ceil(CELL_COOLDOWN_SECONDS / minBlockSeconds) + WINDOW_MARGIN_BLOCKS;
}
