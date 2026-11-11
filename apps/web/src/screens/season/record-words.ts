import {
  CONTAINER_CONTENTS,
  EMPTY_CODE,
  LAKEBED_ENTRIES,
  OUTCOME_WORD_LAYOUT,
  unpackOutcomeWord,
  type LakeZoneEntry,
  type TierIndex,
} from '@deeppull/game-data';

import { formatCoins, formatWeight } from '../../lib/format.ts';

/**
 * The words of the Verification page for the values of a revealed record. A revealed record is
 * public, so these may describe any angler's cast. A value that does not fit the catalog is named
 * as unknown rather than hidden: spotting it is what the page is for.
 */

function coins(amount: number): string {
  return `${formatCoins(BigInt(amount))} ${amount === 1 ? 'coin' : 'coins'}`;
}

/** The name of a lakebed code: `Nothing` for an empty cell. */
export function entryName(code: number): string {
  if (code === EMPTY_CODE) return 'Nothing';
  return LAKEBED_ENTRIES.find((entry) => entry.code === code)?.name ?? `Unknown code ${code}`;
}

/** What an outcome word says came up: name, weight, and the coins at stake. */
export function outcomeWords(outcome: bigint): string {
  if (outcome === 0n) return 'None';
  if (outcome >= 1n << BigInt(OUTCOME_WORD_LAYOUT.totalBits)) return 'Not a valid outcome word';
  const { code, grams, value } = unpackOutcomeWord(outcome);
  const entry = LAKEBED_ENTRIES.find((candidate) => candidate.code === code);
  if (entry === undefined) return `Unknown code ${code}`;
  switch (entry.kind) {
    case 'item':
      return `${entry.name}, ${formatWeight(grams)}, worth ${coins(value)}`;
    case 'container':
      return `${entry.name}, ${formatWeight(grams)}`;
    case 'hazard':
      return `${entry.name}, ${formatWeight(grams)}, penalty ${coins(value)}`;
  }
}

/** The name and tier of a content code: `Nothing` when the record held none. */
export function contentWords(content: number): {
  readonly name: string;
  readonly tier: TierIndex | undefined;
} {
  if (content === 0) return { name: 'Nothing', tier: undefined };
  const found = CONTAINER_CONTENTS.find((candidate) => candidate.code === content);
  return found === undefined
    ? { name: `Unknown content ${content}`, tier: undefined }
    : { name: found.name, tier: found.tier };
}

/** The rolls of a table entry, first to last: `1,000 to 1,249`. */
export function rollRange(entry: Pick<LakeZoneEntry, 'lowerBound' | 'slots'>): string {
  const first = entry.lowerBound.toLocaleString('en-US');
  if (entry.slots <= 1) return first;
  return `${first} to ${(entry.lowerBound + entry.slots - 1).toLocaleString('en-US')}`;
}
