import assert from 'node:assert/strict';

import { getLakeZoneTable, lakeZoneTables, type LakeId, type ZoneId } from '@deeppull/game-data';

/** Catalog codes that Village Pond Shore holds. The rope at level 1 lifts 2 kg. */
export const POND_SHORE_CODE = {
  empty: 0,
  bottleCaps: 1, // 0.05 kg, Junk, sells for 2
  fencePanel: 6, // 8 kg: Heavy for a 2 kg magnet
  charcoalIron: 27, // 3.5 kg: Almost for a 2 kg magnet
  sewingMachine: 31, // 30 kg: Immovable for a 2 kg magnet
  oldGrenade: 58, // 0.6 kg hazard, penalty 15
} as const;

/** The packed outcome word of a lakebed code, as the tables carry it. */
export function wordOfCode(code: number): bigint {
  for (const table of lakeZoneTables()) {
    const entry = table.entries.find((candidate) => candidate.code === code);
    if (entry !== undefined) return entry.word;
  }
  throw new RangeError(`code ${code} is in no lake zone table`);
}

/** The table entry of `code` in a lake zone. Its lower bound is a roll that resolves to it. */
export function entryOf(lakeId: LakeId, zone: ZoneId, code: number) {
  const entry = getLakeZoneTable(lakeId, zone).entries.find((candidate) => candidate.code === code);
  assert.ok(entry, `code ${code} is not in lake ${lakeId} zone ${zone}`);
  return entry;
}
