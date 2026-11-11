import { TREASURE_MAP_CODE } from '@deeppull/game-data';

import { castAfter, type CastSighting } from './sightings.ts';

/**
 * Treasure cells, replayed from public events and the player's own decrypted contents (PRD
 * 8.10). Whether a map call spent a map is encrypted on chain, but the player can work it out:
 * every opened Torn Treasure Map adds one, every map call spends one while any is left.
 */

/** A public event of the player that changes the map counter, in chain order. */
export type MapEvent =
  | {
      readonly kind: 'opened';
      readonly block: bigint;
      readonly index: number;
      readonly recordId: bigint;
    }
  | {
      readonly kind: 'used';
      readonly block: bigint;
      readonly index: number;
      readonly at: number;
      readonly lakeId: number;
      readonly cell: number;
    };

export interface TreasureCell {
  readonly lakeId: number;
  readonly cell: number;
  /** When the map was used. */
  readonly at: number;
}

export interface TreasureReplay {
  /** Cells that hold an Epic or Legendary item, until the player casts there. */
  readonly cells: readonly TreasureCell[];
  /** False when the replay does not end at the decrypted counter: then no cell is shown. */
  readonly consistent: boolean;
}

/**
 * @param contentOf The decrypted content code of an opened record, when known.
 * @param mapCount The decrypted map counter. Undefined until it is read.
 * @param ownCasts The player's casts: a cast at a treasure cell ends the mark.
 */
export function replayTreasure(
  events: readonly MapEvent[],
  contentOf: (recordId: bigint) => number | undefined,
  mapCount: bigint | undefined,
  ownCasts: readonly CastSighting[],
): TreasureReplay {
  const ordered = [...events].sort((a, b) =>
    a.block === b.block ? a.index - b.index : a.block < b.block ? -1 : 1,
  );
  let maps = 0n;
  const marked: TreasureCell[] = [];
  for (const event of ordered) {
    if (event.kind === 'opened') {
      if (contentOf(event.recordId) === TREASURE_MAP_CODE) maps += 1n;
    } else if (maps > 0n) {
      maps -= 1n;
      marked.push({ lakeId: event.lakeId, cell: event.cell, at: event.at });
    }
  }
  if (mapCount !== undefined && maps !== mapCount) return { cells: [], consistent: false };
  return {
    cells: marked.filter((mark) => !castAfter(ownCasts, mark.lakeId, mark.cell, mark.at)),
    consistent: true,
  };
}
