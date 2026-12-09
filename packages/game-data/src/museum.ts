import { CONTAINER_CONTENTS, LAKEBED_ENTRIES, type LakebedEntry } from './catalog/index.ts';
import { TIERS } from './tiers.ts';

/** Museum points for registering any container (PRD 8.13). */
export const MUSEUM_CONTAINER_POINTS = 10;

/** Museum points for registering any hazard (PRD 8.13). */
export const MUSEUM_HAZARD_POINTS = 10;

/** Codes a player can register: 87 items, 9 containers, 4 hazards, 24 container contents. */
export const COLLECTION_SIZE = LAKEBED_ENTRIES.length + CONTAINER_CONTENTS.length;

function lakebedEntryPoints(entry: LakebedEntry): number {
  switch (entry.kind) {
    case 'item':
      return TIERS[entry.tier].museumPoints;
    case 'container':
      return MUSEUM_CONTAINER_POINTS;
    case 'hazard':
      return MUSEUM_HAZARD_POINTS;
  }
}

const POINTS_BY_CODE: ReadonlyMap<number, number> = new Map<number, number>([
  ...LAKEBED_ENTRIES.map((entry): [number, number] => [entry.code, lakebedEntryPoints(entry)]),
  ...CONTAINER_CONTENTS.map((content): [number, number] => [
    content.code,
    TIERS[content.tier].museumPoints,
  ]),
]);

/**
 * Points for registering a code once. The first discovery of a code in a
 * season earns the same amount a second time.
 */
export function museumEntryPoints(code: number): number {
  const points = POINTS_BY_CODE.get(code);
  if (points === undefined) {
    throw new RangeError(`Code ${code} is not part of the museum collection.`);
  }
  return points;
}

/** Points of a complete collection, tier set bonuses included, first discoveries excluded. */
export function completeCollectionPoints(): number {
  let total = 0;
  for (const points of POINTS_BY_CODE.values()) total += points;
  for (const tier of TIERS) total += tier.setBonus;
  return total;
}
