import { isStuckResult, strainBound, type StrainBound } from '@deeppull/game-data';

import type { OwnRecord } from '../state/record-book.ts';
import type { Strain } from '../systems/fishing-flow.ts';
import { castSince, type CastSighting } from './sightings.ts';

/** What the player knows about an object stuck in a cell (PRD 8.4). */
export interface StuckKnowledge {
  readonly strain: Strain;
  readonly bound: StrainBound;
  /** True when a magnet the player can use here lifts the heaviest weight the bound allows. */
  readonly liftable: boolean;
  /** True when somebody else cast at the cell since: the object may be gone. */
  readonly stale: boolean;
  /** When the strain was read. */
  readonly at: number;
}

const STRAIN_OF = { 4: 'almost', 5: 'heavy', 6: 'immovable' } as const;

/**
 * The stuck cells of a lake. The latest own cast that hooked the object lying in a cell decides:
 * a stuck result is kept with its weight bound, any other result clears what was known. A drifter
 * says nothing about the cell and leaves its object in place (ADR 0015), so it is skipped.
 *
 * @param liftCapacity The capacity of the strongest magnet the player can use at the lake.
 * @param changes What else changes a cell: casts of other players on the shared lake (they may
 *   have lifted it), and the player's own treasure map uses (they put a new item there).
 */
export function stuckCells(
  records: readonly OwnRecord[],
  lakeId: number,
  liftCapacity: number | undefined,
  changes: readonly CastSighting[],
): Map<number, StuckKnowledge> {
  const latest = new Map<number, OwnRecord>();
  for (const record of records) {
    if (record.lakeId === lakeId && record.hooked) latest.set(record.cell, record);
  }

  const stuck = new Map<number, StuckKnowledge>();
  for (const [cell, record] of latest) {
    if (!isStuckResult(record.result)) continue;
    const bound = strainBound(record.result, record.capacityGrams);
    stuck.set(cell, {
      strain: STRAIN_OF[record.result],
      bound,
      liftable:
        liftCapacity !== undefined &&
        bound.atMostGrams !== undefined &&
        liftCapacity >= bound.atMostGrams,
      stale: castSince(changes, lakeId, cell, record.timestamp),
      at: record.timestamp,
    });
  }
  return stuck;
}
