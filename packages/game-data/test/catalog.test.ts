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
  isContainerCode,
  isContentCode,
  isHazardCode,
  isItemCode,
  lakebedEntryByCode,
  minTool,
} from '../src/index.ts';

/**
 * Sell price column of PRD section 10.1, codes 1 to 48 and 62 to 100: tier base times class
 * multiplier, rounded half up (class 2 Junk 12.5 sells for 13, class 2 Common 37.5 for 38).
 */
const PRD_PRICES = [
  5, 5, 5, 5, 5, 13, 13, 13, 30, 30, 70, 15, 15, 15, 15, 15, 38, 38, 38, 38, 90, 90, 210, 40, 40,
  40, 40, 100, 100, 100, 240, 240, 560, 120, 120, 300, 300, 720, 720, 1680, 400, 1000, 2400, 5600,
  1500, 3750, 9000, 21000,
  // Codes 62 to 100 (ADR 0022).
  13, 15, 15, 15, 15, 15, 15, 15, 38, 38, 90, 40, 40, 40, 40, 100, 240, 120, 120, 120, 120, 120,
  120, 120, 120, 120, 300, 300, 400, 400, 400, 400, 1000, 1000, 2400, 1500, 1500, 1500, 1500,
];

/**
 * Minimum tool column of PRD sections 10.1 to 10.3 as "class.level", in the order of
 * `LAKEBED_ENTRIES`: items 1 to 48 and 62 to 100, containers 49 to 57, hazards 58 to 61.
 */
const PRD_MIN_TOOLS =
  '1.1 1.1 1.1 1.1 1.1 2.1 2.1 2.2 3.1 3.1 4.1 1.1 1.1 1.1 1.1 1.1 2.1 2.1 2.1 2.2 3.1 3.2 4.1 ' +
  '1.1 1.1 1.1 1.2 2.1 2.1 2.2 3.1 3.1 4.1 1.1 1.2 2.1 2.1 3.3 3.3 4.1 1.1 2.2 3.1 4.2 1.1 2.2 ' +
  '3.3 4.3 ' +
  '2.2 1.1 1.1 1.1 1.1 1.1 1.1 1.1 2.1 2.1 3.1 1.1 1.1 1.1 1.1 2.1 3.1 1.1 1.1 1.1 1.1 1.1 1.1 ' +
  '1.1 1.1 1.1 2.1 2.1 1.1 1.1 1.1 1.1 2.1 2.3 3.2 1.1 1.1 1.1 1.1 ' +
  '1.1 1.3 2.2 2.1 2.3 3.1 3.3 4.1 4.2 1.1 1.3 2.1 4.1';

const codesOf = (entries: readonly { code: number }[]): number[] =>
  entries.map((entry) => entry.code);

const span = (first: number, last: number): number[] =>
  Array.from({ length: last - first + 1 }, (_, offset) => first + offset);

const formatMinTool = (grams: number): string => {
  const tool = minTool(grams);
  return tool === undefined ? 'none' : `${tool.toolClass}.${tool.level}`;
};

describe('catalog codes', () => {
  it('numbers the 87 direct items 1 to 48, then 62 to 100', () => {
    expect(codesOf(DIRECT_ITEMS)).toEqual([...span(1, 48), ...span(62, 100)]);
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

  it('lists all 100 lakebed entries once: items, containers, then hazards', () => {
    expect(codesOf(LAKEBED_ENTRIES)).toEqual([
      ...codesOf(DIRECT_ITEMS),
      ...codesOf(CONTAINERS),
      ...codesOf(HAZARDS),
    ]);
    expect([...codesOf(LAKEBED_ENTRIES)].sort((a, b) => a - b)).toEqual(span(1, 100));
  });

  it('orders each block of direct items by tier', () => {
    for (const block of [CODE_RANGES.item, CODE_RANGES.extraItem]) {
      const tiers = DIRECT_ITEMS.filter(
        (item) => item.code >= block.first && item.code <= block.last,
      ).map((item) => item.tier);
      expect(tiers).toEqual([...tiers].sort((a, b) => a - b));
    }
  });

  it('keeps every class 1 item of the second block within the rope at level 1 (ADR 0022)', () => {
    const added = DIRECT_ITEMS.filter((item) => item.code >= CODE_RANGES.extraItem.first);
    for (const item of added.filter((candidate) => candidate.toolClass === 1)) {
      expect(item.grams, item.name).toBeLessThanOrEqual(2_000);
    }
  });

  it('publishes the code ranges', () => {
    expect(CODE_RANGES).toEqual({
      item: { first: 1, last: 48 },
      extraItem: { first: 62, last: 100 },
      container: { first: 49, last: 57 },
      hazard: { first: 58, last: 61 },
      content: { first: 101, last: 124 },
    });
  });

  it('classifies a code by its range', () => {
    expect([1, 48, 62, 100].every(isItemCode)).toBe(true);
    expect([0, 49, 61, 101].some(isItemCode)).toBe(false);
    expect([49, 57].every(isContainerCode)).toBe(true);
    expect([58, 61].every(isHazardCode)).toBe(true);
    expect([57, 62, 100, 101].some(isHazardCode)).toBe(false);
    expect([101, 124].every(isContentCode)).toBe(true);
  });

  it('finds a lakebed entry by its code', () => {
    expect(lakebedEntryByCode(44).name).toBe('Sunken Car');
    expect(lakebedEntryByCode(57).name).toBe('Vault Safe');
    expect(lakebedEntryByCode(61).name).toBe('Aerial Bomb');
    expect(lakebedEntryByCode(62).name).toBe('Rusty Wheelbarrow');
    expect(lakebedEntryByCode(100).name).toBe("Roman Mason's Hammer");
  });

  it('rejects a code that is not a lakebed entry', () => {
    expect(() => lakebedEntryByCode(0)).toThrow(RangeError);
    expect(() => lakebedEntryByCode(101)).toThrow(RangeError);
    expect(() => lakebedEntryByCode(125)).toThrow(RangeError);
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
    expect(lakebedEntryByCode(45).grams).toBe(1_800);
    expect(lakebedEntryByCode(48).grams).toBe(1_200_000);
    expect(lakebedEntryByCode(57).grams).toBe(700_000);
  });

  it('gives an item its sell price as the outcome word value', () => {
    expect(entryWordValue(lakebedEntryByCode(48))).toBe(21_000);
  });

  it('gives a container the outcome word value zero', () => {
    expect(CONTAINERS.map(entryWordValue)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('gives a hazard its penalty as the outcome word value', () => {
    expect(HAZARDS.map(entryWordValue)).toEqual([50, 50, 150, 1_000]);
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
    expect([101, 105, 109, 113, 117, 121].map(contentValue)).toEqual([8, 35, 100, 350, 1400, 5500]);
    expect(contentValue(115)).toBe(350);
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
