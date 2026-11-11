import { describe, expect, it } from 'vitest';

import {
  CODE_RANGES,
  CONTAINER_CONTENTS,
  CONTAINERS,
  DIRECT_ITEMS,
  HAZARDS,
  LAKEBED_ENTRIES,
  TREASURE_MAP_CODE,
  contentCode,
  contentValue,
  entryWordValue,
  itemSellPrice,
  lakebedEntryByCode,
  minTool,
} from '../src/index.ts';

/** Sell price column of PRD section 10.1, codes 1 to 48. */
const PRD_PRICES = [
  2, 2, 2, 2, 2, 6, 6, 6, 16, 16, 40, 8, 8, 8, 8, 8, 24, 24, 24, 24, 64, 64, 160, 25, 25, 25, 25,
  75, 75, 75, 200, 200, 500, 80, 80, 240, 240, 640, 640, 1600, 300, 900, 2400, 6000, 1200, 3600,
  9600, 24000,
];

/** Minimum tool column of PRD sections 10.1 to 10.3 as "class.level", codes 1 to 61. */
const PRD_MIN_TOOLS =
  '1.1 1.1 1.1 1.1 1.1 2.1 2.1 2.2 3.1 3.1 4.1 1.1 1.1 1.1 1.1 1.1 2.1 2.1 2.1 2.2 3.1 3.2 4.1 ' +
  '1.1 1.1 1.1 1.2 2.1 2.1 2.2 3.1 3.1 4.1 1.1 1.2 2.1 2.1 3.3 3.3 4.1 1.1 2.2 3.1 4.2 1.2 2.2 ' +
  '3.3 4.3 1.1 1.3 2.2 2.1 2.3 3.1 3.3 4.1 4.2 1.1 1.3 2.1 4.1';

const codesOf = (entries: readonly { code: number }[]): number[] =>
  entries.map((entry) => entry.code);

const span = (first: number, last: number): number[] =>
  Array.from({ length: last - first + 1 }, (_, offset) => first + offset);

const formatMinTool = (grams: number): string => {
  const tool = minTool(grams);
  return tool === undefined ? 'none' : `${tool.toolClass}.${tool.level}`;
};

describe('catalog codes', () => {
  it('numbers the 48 direct items 1 to 48', () => {
    expect(codesOf(DIRECT_ITEMS)).toEqual(span(1, 48));
  });

  it('numbers the 9 containers 49 to 57', () => {
    expect(codesOf(CONTAINERS)).toEqual(span(49, 57));
  });

  it('numbers the 4 hazards 58 to 61', () => {
    expect(codesOf(HAZARDS)).toEqual(span(58, 61));
  });

  it('numbers the 24 container contents 101 to 124', () => {
    expect(codesOf(CONTAINER_CONTENTS)).toEqual(span(101, 124));
  });

  it('lists all 61 lakebed entries in ascending code order', () => {
    expect(codesOf(LAKEBED_ENTRIES)).toEqual(span(1, 61));
  });

  it('orders direct items by tier', () => {
    const tiers = DIRECT_ITEMS.map((item) => item.tier);
    expect(tiers).toEqual([...tiers].sort((a, b) => a - b));
  });

  it('makes Rare or better exactly codes 34 to 48', () => {
    expect(codesOf(DIRECT_ITEMS.filter((item) => item.tier >= 3))).toEqual(span(34, 48));
  });

  it('publishes the code ranges', () => {
    expect(CODE_RANGES).toEqual({
      item: { first: 1, last: 48 },
      rareOrBetterItem: { first: 34, last: 48 },
      container: { first: 49, last: 57 },
      hazard: { first: 58, last: 61 },
      content: { first: 101, last: 124 },
    });
  });

  it('finds a lakebed entry by its code', () => {
    expect(lakebedEntryByCode(44).name).toBe('Sunken Car');
    expect(lakebedEntryByCode(57).name).toBe('Vault Safe');
    expect(lakebedEntryByCode(61).name).toBe('Aerial Bomb');
  });

  it('rejects a code that is not a lakebed entry', () => {
    expect(() => lakebedEntryByCode(0)).toThrow(RangeError);
    expect(() => lakebedEntryByCode(62)).toThrow(RangeError);
    expect(() => lakebedEntryByCode(101)).toThrow(RangeError);
  });
});

describe('catalog values', () => {
  it('derives every sell price of PRD 10.1', () => {
    expect(DIRECT_ITEMS.map(itemSellPrice)).toEqual(PRD_PRICES);
  });

  it('derives every minimum tool of PRD 10', () => {
    expect(LAKEBED_ENTRIES.map((entry) => formatMinTool(entry.grams)).join(' ')).toBe(
      PRD_MIN_TOOLS,
    );
  });

  it('keeps every entry liftable by its own tool class', () => {
    for (const entry of LAKEBED_ENTRIES) {
      expect(minTool(entry.grams)?.toolClass, entry.name).toBe(entry.toolClass);
    }
  });

  it('stores weights in grams', () => {
    expect(lakebedEntryByCode(1).grams).toBe(50);
    expect(lakebedEntryByCode(12).grams).toBe(150);
    expect(lakebedEntryByCode(48).grams).toBe(1_200_000);
    expect(lakebedEntryByCode(57).grams).toBe(700_000);
  });

  it('gives an item its sell price as the outcome word value', () => {
    expect(entryWordValue(lakebedEntryByCode(48))).toBe(24_000);
  });

  it('gives a container the outcome word value zero', () => {
    expect(CONTAINERS.map(entryWordValue)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('gives a hazard its penalty as the outcome word value', () => {
    expect(HAZARDS.map(entryWordValue)).toEqual([15, 15, 45, 300]);
  });
});

describe('container contents', () => {
  it('derives the content code from tier and variant', () => {
    expect(contentCode(0, 0)).toBe(101);
    expect(contentCode(3, 3)).toBe(116);
    expect(contentCode(5, 3)).toBe(124);
    for (const content of CONTAINER_CONTENTS) {
      expect(contentCode(content.tier, content.variant)).toBe(content.code);
    }
  });

  it('prices contents by tier', () => {
    expect([101, 105, 109, 113, 117, 121].map(contentValue)).toEqual([5, 25, 80, 300, 1200, 5000]);
    expect(contentValue(115)).toBe(300);
  });

  it('gives the Torn Treasure Map no coin value', () => {
    expect(TREASURE_MAP_CODE).toBe(116);
    expect(contentValue(TREASURE_MAP_CODE)).toBe(0);
  });

  it('rejects a code outside 101 to 124', () => {
    expect(() => contentValue(100)).toThrow(RangeError);
    expect(() => contentValue(125)).toThrow(RangeError);
  });

  it('names the contents as in PRD 11.2', () => {
    const names = new Map(CONTAINER_CONTENTS.map((content) => [content.code, content.name]));
    expect(names.get(103)).toBe('Rubber Duck');
    expect(names.get(116)).toBe('Torn Treasure Map');
    expect(names.get(121)).toBe('Royal Crown');
    expect(names.get(124)).toBe('Ancient Gold Mask');
  });
});
