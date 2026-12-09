import { describe, expect, it } from 'vitest';

import {
  BEGINNER_TABLE,
  DEFAULT_TABLE_INPUTS,
  LAKE_IDS,
  LAKE_ZONE_CLASS_WEIGHTS,
  ROLL_SLOTS,
  TABLE_SLOTS,
  ZONE_IDS,
  ZONE_LIGHT_FAVOUR,
  buildBeginnerTable,
  buildLakeZoneTable,
  entryWordValue,
  forClass,
  forLake,
  getBeginnerTable,
  getLakeTable,
  getLakeZoneTable,
  lakeTables,
  lakeZoneTables,
  lakebedEntryByCode,
  lightLimitGrams,
  lookupPlain,
  unpackOutcomeWord,
  type LakeZoneEntry,
  type RollTable,
} from '../../src/index.ts';

const tables = lakeZoneTables();
const beginnerTables = LAKE_IDS.map((lakeId) => getBeginnerTable(lakeId));

/** Position of an entry in the roll range order of PRD 8.5. */
function orderRank(entry: LakeZoneEntry): number {
  if (entry.kind === 'empty') return 0;
  const catalogEntry = lakebedEntryByCode(entry.code);
  switch (catalogEntry.kind) {
    case 'hazard':
      return 1;
    case 'container':
      return 4;
    case 'item':
      if (catalogEntry.tier <= 2) return 2;
      return catalogEntry.tier === 3 ? 3 : catalogEntry.tier + 1;
  }
}

const label = (table: RollTable): string => `lake ${table.lakeId} slot ${table.slot}`;

describe('lake zone tables', () => {
  it('builds 12 tables, lake by lake and zone by zone', () => {
    expect(tables.map((table) => [table.lakeId, table.zone])).toEqual(
      LAKE_IDS.flatMap((lakeId) => ZONE_IDS.map((zone) => [lakeId, zone])),
    );
  });

  it('has 54, 38, 56, 57 entries in every zone of lakes 1 to 4', () => {
    expect(
      LAKE_IDS.map((lakeId) =>
        ZONE_IDS.map((zone) => getLakeZoneTable(lakeId, zone).entries.length),
      ),
    ).toEqual([
      [54, 54, 54],
      [38, 38, 38],
      [56, 56, 56],
      [57, 57, 57],
    ]);
  });

  it('totals 65,536 slots in every table', () => {
    for (const table of tables) {
      const total = table.entries.reduce((slots, entry) => slots + entry.slots, 0);
      expect(total, label(table)).toBe(ROLL_SLOTS);
    }
  });

  it('starts at roll 0 and stacks the entries without gaps', () => {
    for (const table of tables) {
      let expectedLowerBound = 0;
      for (const entry of table.entries) {
        expect(entry.lowerBound, label(table)).toBe(expectedLowerBound);
        expect(entry.slots, label(table)).toBeGreaterThan(0);
        expectedLowerBound += entry.slots;
      }
    }
  });

  it('holds 11 slots in its rarest entry', () => {
    const rarest = Math.min(
      ...tables.flatMap((table) => table.entries.map((entry) => entry.slots)),
    );
    expect(rarest).toBe(11);
  });

  it('orders entries Empty, hazards, Junk to Uncommon, Rare, containers, Epic, Legendary', () => {
    for (const table of tables) {
      const keys = table.entries.map((entry) => orderRank(entry) * 1_000 + entry.code);
      expect(keys, label(table)).toEqual([...keys].sort((a, b) => a - b));
    }
  });

  it('starts every table with exactly one Empty entry', () => {
    for (const table of tables) {
      expect(
        table.entries.map((entry) => entry.kind).filter((kind) => kind === 'empty'),
        label(table),
      ).toEqual(['empty']);
      expect(table.entries[0]?.code, label(table)).toBe(0);
    }
  });

  it('never contains a class without weight at that lake', () => {
    for (const table of tables) {
      for (const entry of table.entries) {
        if (entry.kind === 'empty') continue;
        const { toolClass } = lakebedEntryByCode(entry.code);
        expect(
          forClass(forLake(LAKE_ZONE_CLASS_WEIGHTS, table.lakeId)[table.zone], toolClass),
          label(table),
        ).toBeGreaterThan(0);
      }
    }
  });

  it('prefers items that are at home in the lake and falls back to the global pool', () => {
    const codes = new Set(getLakeZoneTable(1, 0).entries.map((entry) => entry.code));
    // Village Pond has its own class 1 Junk and Common items.
    expect([1, 2, 3, 4, 5, 63, 64, 65].every((code) => codes.has(code))).toBe(true);
    // Door Hinge and the Wrench are class 1 Common items of other lakes and must not leak in.
    expect(codes.has(13) || codes.has(16)).toBe(false);
    // The pond has class 1 Rare items of its own, so the Old Dagger and the Small Cannonball
    // stay out (ADR 0022).
    expect([79, 80, 81].every((code) => codes.has(code))).toBe(true);
    expect(codes.has(34) || codes.has(35)).toBe(false);
    // The pond has no class 3 Rare item of its own, so both global ones appear.
    expect(codes.has(38) && codes.has(39)).toBe(true);
  });

  it('splits a pool evenly between members of the same weight', () => {
    const slots = getLakeZoneTable(1, 0)
      .entries.filter((entry) => entry.code >= 1 && entry.code <= 5)
      .map((entry) => entry.slots);
    expect(Math.max(...slots) - Math.min(...slots)).toBeLessThanOrEqual(1);
  });

  it('favours what the level 1 magnet of a class lifts by 4 to 1 at Shore and not deeper', () => {
    expect(ZONE_LIGHT_FAVOUR).toEqual([4, 1, 1]);
    // Village Pond class 1 Uncommon: Skeleton Key and Horseshoe weigh at most 2 kg, Charcoal Iron does not.
    const slots = (zone: 0 | 1, code: number): number =>
      getLakeZoneTable(1, zone).entries.find((entry) => entry.code === code)?.slots ?? 0;
    const limit = lightLimitGrams(1);
    expect(lakebedEntryByCode(27).grams).toBeGreaterThan(limit);
    for (const light of [24, 25]) {
      expect(lakebedEntryByCode(light).grams).toBeLessThanOrEqual(limit);
      expect(Math.abs(slots(0, light) - 4 * slots(0, 27))).toBeLessThanOrEqual(4);
      expect(Math.abs(slots(1, light) - slots(1, 27))).toBeLessThanOrEqual(1);
    }
  });

  it('packs each word from the catalog entry and Empty as zero', () => {
    for (const table of tables) {
      for (const entry of table.entries) {
        if (entry.kind === 'empty') {
          expect(entry.word).toBe(0n);
          continue;
        }
        const catalogEntry = lakebedEntryByCode(entry.code);
        expect(unpackOutcomeWord(entry.word)).toEqual({
          code: catalogEntry.code,
          grams: catalogEntry.grams,
          value: entryWordValue(catalogEntry),
        });
      }
    }
  });

  it('returns the same table object on repeated calls', () => {
    expect(getLakeZoneTable(3, 2)).toBe(getLakeZoneTable(3, 2));
  });

  it('rebuilds the shipped table from the default inputs', () => {
    expect(buildLakeZoneTable(DEFAULT_TABLE_INPUTS, 3, 2)).toEqual(getLakeZoneTable(3, 2));
  });

  it('fails when a class with weight has no container anywhere in the catalog', () => {
    const inputs = {
      ...DEFAULT_TABLE_INPUTS,
      containers: DEFAULT_TABLE_INPUTS.containers.filter((container) => container.toolClass !== 4),
    };
    expect(() => buildLakeZoneTable(inputs, 3, 0)).toThrow(/container.*class 4/);
  });
});

describe('thresholds', () => {
  it('puts tMetal at 8240, 8192, 8528, 8672 in the Shore zone of lakes 1 to 4', () => {
    expect(LAKE_IDS.map((lakeId) => getLakeZoneTable(lakeId, 0).tMetal)).toEqual([
      8_240, 8_192, 8_528, 8_672,
    ]);
  });

  it('puts tMetal on the first roll that is not Empty', () => {
    for (const table of tables) {
      expect(lookupPlain(table.lakeId, table.zone, table.tMetal - 1).kind, label(table)).toBe(
        'empty',
      );
      expect(lookupPlain(table.lakeId, table.zone, table.tMetal).kind, label(table)).not.toBe(
        'empty',
      );
    }
  });

  it('puts tValuable on the first Rare item', () => {
    for (const table of tables) {
      const first = lookupPlain(table.lakeId, table.zone, table.tValuable);
      const before = lookupPlain(table.lakeId, table.zone, table.tValuable - 1);
      expect(orderRank(first), label(table)).toBe(3);
      expect(orderRank(before), label(table)).toBeLessThan(3);
    }
  });

  it('puts tTreasure on the first Epic item, right after the containers', () => {
    for (const table of tables) {
      const first = lookupPlain(table.lakeId, table.zone, table.tTreasure);
      const before = lookupPlain(table.lakeId, table.zone, table.tTreasure - 1);
      expect(orderRank(first), label(table)).toBe(5);
      expect(orderRank(before), label(table)).toBe(4);
    }
  });

  it('makes 30.9%, 39.3%, 48.5% of rolls valuable in Shore, Mid, Deep of every lake', () => {
    for (const lakeId of LAKE_IDS) {
      const chances = ZONE_IDS.map((zone) =>
        (((ROLL_SLOTS - getLakeZoneTable(lakeId, zone).tValuable) / ROLL_SLOTS) * 100).toFixed(1),
      );
      expect(chances, `lake ${lakeId}`).toEqual(['30.9', '39.3', '48.5']);
    }
  });
});

describe('beginner tables', () => {
  const ropeLimit = lightLimitGrams(1);

  it('builds one beginner table per lake in slot 3, next to the three zones', () => {
    expect(BEGINNER_TABLE).toBe(3);
    expect(TABLE_SLOTS).toEqual([0, 1, 2, 3]);
    expect(beginnerTables.map((table) => [table.lakeId, table.slot])).toEqual(
      LAKE_IDS.map((lakeId) => [lakeId, BEGINNER_TABLE]),
    );
    expect(lakeTables().map((table) => [table.lakeId, table.slot])).toEqual(
      LAKE_IDS.flatMap((lakeId) => TABLE_SLOTS.map((slot) => [lakeId, slot])),
    );
    expect(getLakeTable(2, BEGINNER_TABLE)).toBe(getBeginnerTable(2));
    expect(getLakeTable(2, 1)).toBe(getLakeZoneTable(2, 1));
  });

  it('has 18, 17, 18, 17 entries in lakes 1 to 4 and totals 65,536 slots', () => {
    expect(beginnerTables.map((table) => table.entries.length)).toEqual([18, 17, 18, 17]);
    for (const table of beginnerTables) {
      expect(table.entries.reduce((slots, entry) => slots + entry.slots, 0)).toBe(ROLL_SLOTS);
      expect(table.entries[0]?.lowerBound).toBe(0);
    }
  });

  it('holds only class 1 objects the starting rope lifts: never Empty, never a hazard', () => {
    for (const table of beginnerTables) {
      for (const entry of table.entries) {
        expect(['item', 'container'], label(table)).toContain(entry.kind);
        const catalogEntry = lakebedEntryByCode(entry.code);
        expect(catalogEntry.toolClass, label(table)).toBe(1);
        expect(catalogEntry.grams, label(table)).toBeLessThanOrEqual(ropeLimit);
      }
    }
  });

  it('keeps the PRD 8.5 entry order and makes 41.9% of rolls valuable', () => {
    for (const table of beginnerTables) {
      const keys = table.entries.map((entry) => orderRank(entry) * 1_000 + entry.code);
      expect(keys, label(table)).toEqual([...keys].sort((a, b) => a - b));
      expect((((ROLL_SLOTS - table.tValuable) / ROLL_SLOTS) * 100).toFixed(1)).toBe('41.9');
      expect(table.tMetal).toBe(0);
    }
  });

  it('gives every lake a Legendary in its beginner table', () => {
    for (const table of beginnerTables) {
      expect(
        table.entries.some((entry) => {
          const catalogEntry = lakebedEntryByCode(entry.code);
          return catalogEntry.kind === 'item' && catalogEntry.tier === 5;
        }),
        label(table),
      ).toBe(true);
    }
  });

  it('rebuilds the shipped beginner table from the default inputs', () => {
    expect(buildBeginnerTable(DEFAULT_TABLE_INPUTS, 4)).toEqual(getBeginnerTable(4));
  });

  it('fails when the beginner weights allow a hazard', () => {
    const inputs = {
      ...DEFAULT_TABLE_INPUTS,
      beginnerCategoryWeights: { empty: 0, item: 216, container: 32, hazard: 8 },
    };
    expect(() => buildBeginnerTable(inputs, 1)).toThrow(/hazard/);
  });

  it('looks up a beginner roll through lookupPlain with slot 3', () => {
    const table = getBeginnerTable(3);
    expect(lookupPlain(3, BEGINNER_TABLE, 0)).toBe(table.entries[0]);
    expect(lookupPlain(3, BEGINNER_TABLE, 65_535)).toBe(table.entries.at(-1));
  });
});

describe('plaintext lookup', () => {
  it('resolves roll 0 to Empty and roll 65535 to the last entry', () => {
    for (const table of tables) {
      expect(lookupPlain(table.lakeId, table.zone, 0).kind).toBe('empty');
      expect(lookupPlain(table.lakeId, table.zone, 65_535)).toBe(table.entries.at(-1));
    }
  });

  it('resolves every lower bound to its entry and the roll below it to the previous entry', () => {
    for (const table of tables) {
      table.entries.forEach((entry, index) => {
        expect(lookupPlain(table.lakeId, table.zone, entry.lowerBound)).toBe(entry);
        expect(lookupPlain(table.lakeId, table.zone, entry.lowerBound + entry.slots - 1)).toBe(
          entry,
        );
        if (index > 0) {
          expect(lookupPlain(table.lakeId, table.zone, entry.lowerBound - 1)).toBe(
            table.entries[index - 1],
          );
        }
      });
    }
  });

  it('throws RangeError for a roll outside 0 to 65535', () => {
    expect(() => lookupPlain(1, 0, -1)).toThrow(RangeError);
    expect(() => lookupPlain(1, 0, 65_536)).toThrow(RangeError);
  });

  it('throws RangeError for a fractional roll', () => {
    expect(() => lookupPlain(1, 0, 0.5)).toThrow(RangeError);
  });
});
