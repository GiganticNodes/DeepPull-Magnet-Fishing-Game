import { describe, expect, it } from 'vitest';

import {
  DEFAULT_TABLE_INPUTS,
  LAKE_CLASS_WEIGHTS,
  LAKE_IDS,
  ROLL_SLOTS,
  ZONE_IDS,
  buildLakeZoneTable,
  entryWordValue,
  forClass,
  forLake,
  getLakeZoneTable,
  lakeZoneTables,
  lakebedEntryByCode,
  lookupPlain,
  unpackOutcomeWord,
  type LakeZoneEntry,
  type LakeZoneTable,
} from '../../src/index.ts';

const tables = lakeZoneTables();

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

const label = (table: LakeZoneTable): string => `lake ${table.lakeId} zone ${table.zone}`;

describe('lake zone tables', () => {
  it('builds 12 tables, lake by lake and zone by zone', () => {
    expect(tables.map((table) => [table.lakeId, table.zone])).toEqual(
      LAKE_IDS.flatMap((lakeId) => ZONE_IDS.map((zone) => [lakeId, zone])),
    );
  });

  it('has 42, 27, 48, 45 entries in every zone of lakes 1 to 4', () => {
    expect(
      LAKE_IDS.map((lakeId) =>
        ZONE_IDS.map((zone) => getLakeZoneTable(lakeId, zone).entries.length),
      ),
    ).toEqual([
      [42, 42, 42],
      [27, 27, 27],
      [48, 48, 48],
      [45, 45, 45],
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

  it('holds 8 slots in its rarest entry', () => {
    const rarest = Math.min(
      ...tables.flatMap((table) => table.entries.map((entry) => entry.slots)),
    );
    expect(rarest).toBe(8);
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
          forClass(forLake(LAKE_CLASS_WEIGHTS, table.lakeId), toolClass),
          label(table),
        ).toBeGreaterThan(0);
      }
    }
  });

  it('prefers items that are at home in the lake and falls back to the global pool', () => {
    const codes = new Set(getLakeZoneTable(1, 0).entries.map((entry) => entry.code));
    // Village Pond has its own class 1 Junk and Common items.
    expect([1, 2, 3, 4, 5, 16].every((code) => codes.has(code))).toBe(true);
    // Door Hinge is a City River class 1 Common item and must not leak into the pond.
    expect(codes.has(13)).toBe(false);
    // The pond has no class 1 Rare item of its own, so both global ones appear.
    expect(codes.has(34) && codes.has(35)).toBe(true);
  });

  it('splits a pool evenly between its members', () => {
    const slots = getLakeZoneTable(1, 0)
      .entries.filter((entry) => entry.code >= 1 && entry.code <= 5)
      .map((entry) => entry.slots);
    expect(Math.max(...slots) - Math.min(...slots)).toBeLessThanOrEqual(1);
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
  it('puts tMetal at 13456, 13312, 14176, 14560 in the Shore zone of lakes 1 to 4', () => {
    expect(LAKE_IDS.map((lakeId) => getLakeZoneTable(lakeId, 0).tMetal)).toEqual([
      13_456, 13_312, 14_176, 14_560,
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

  it('makes 14.3%, 21.7%, 30.3% of rolls valuable in Shore, Mid, Deep of every lake', () => {
    for (const lakeId of LAKE_IDS) {
      const chances = ZONE_IDS.map((zone) =>
        (((ROLL_SLOTS - getLakeZoneTable(lakeId, zone).tValuable) / ROLL_SLOTS) * 100).toFixed(1),
      );
      expect(chances, `lake ${lakeId}`).toEqual(['14.3', '21.7', '30.3']);
    }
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
