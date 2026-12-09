import {
  CAST_RESULT,
  CONTAINER_CONTENTS,
  LAKEBED_ENTRIES,
  lakebedEntryByCode,
  unpackOutcomeWord,
  type ContainerContent,
  type LakebedEntry,
} from '@deeppull/game-data';

import type { OwnRecord } from '../state/record-book.ts';
import { heldItem } from './inventory.ts';
import { isRegistered, type MuseumMasks } from './museum.ts';

/**
 * The item journal (PRD 8.16): every code a player can find, built from the player's own
 * decrypted records only. It is private and lives in memory like the record book.
 */

/** Anything the journal lists: a lakebed entry (item, container, hazard) or a content. */
export type JournalSubject = LakebedEntry | ContainerContent;

export interface JournalEntry {
  readonly entry: JournalSubject;
  readonly found: boolean;
  /** How often the player found it: catches, lifted hazards, opened contents. */
  readonly count: number;
  /** True when the player registered it at the museum (public). */
  readonly registered: boolean;
}

/**
 * The 124 journal subjects: the 100 lakebed entries by kind (87 direct items, 9 containers, 4
 * hazards), then the 24 contents.
 */
export const JOURNAL_SUBJECTS: readonly JournalSubject[] = [
  ...LAKEBED_ENTRIES,
  ...CONTAINER_CONTENTS,
];

/**
 * The codes a record brought up: the item or container of a catch, the content of an opened
 * container, or the hazard that was lifted. Errors never repeat a decrypted value.
 */
export function codesOf(record: OwnRecord): number[] {
  if (record.result === CAST_RESULT.caught) {
    const held = heldItem(record);
    if (held.kind === 'item') return [held.item.code];
    return held.content === undefined
      ? [held.container.code]
      : [held.container.code, held.content.code];
  }
  if (record.result === CAST_RESULT.hazard) {
    const entry = lakebedEntryByCode(unpackOutcomeWord(record.outcome).code);
    if (entry.kind !== 'hazard') throw new RangeError(`Record ${record.id} holds no hazard.`);
    return [entry.code];
  }
  return [];
}

/** How often each code turns up in the player's records. */
export function findCounts(records: readonly OwnRecord[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const record of records) {
    for (const code of codesOf(record)) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return counts;
}

/**
 * The 124 journal entries in catalog order.
 *
 * @param museum The public museum masks of the player. Undefined while they load: nothing
 * reads as registered then.
 */
export function journalOf(
  records: readonly OwnRecord[],
  museum: MuseumMasks | undefined,
): JournalEntry[] {
  const counts = findCounts(records);
  return JOURNAL_SUBJECTS.map((entry) => {
    const count = counts.get(entry.code) ?? 0;
    return {
      entry,
      found: count > 0,
      count,
      registered: museum !== undefined && isRegistered(museum, entry.code),
    };
  });
}
