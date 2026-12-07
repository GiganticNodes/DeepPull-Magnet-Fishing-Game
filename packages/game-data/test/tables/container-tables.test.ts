import { describe, expect, it } from 'vitest';

import {
  CONTAINER_THRESHOLD_BITS,
  CONTAINERS,
  TIER_INDICES,
  containerExpectedCoins,
  containerMapChance,
  containerTableByCode,
  containerTables,
  containerTierForRoll,
  unpackContainerThresholds,
} from '../../src/index.ts';

const allTierRolls = Array.from({ length: 256 }, (_, roll) => roll);

describe('container tables', () => {
  it('builds one table per container in code order', () => {
    expect(containerTables().map((table) => table.code)).toEqual([
      49, 50, 51, 52, 53, 54, 55, 56, 57,
    ]);
  });

  it('builds cumulative thresholds from the tier weights', () => {
    expect(containerTableByCode(49).thresholds).toEqual([64, 176, 232, 252, 256]);
    expect(containerTableByCode(57).thresholds).toEqual([0, 30, 90, 170, 230]);
  });

  it('never rolls Legendary from a Tin Coin Box', () => {
    const table = containerTableByCode(49);
    expect(Math.max(...allTierRolls.map((roll) => containerTierForRoll(table, roll)))).toBe(4);
  });

  it('never rolls Junk from a Vault Safe', () => {
    const table = containerTableByCode(57);
    expect(Math.min(...allTierRolls.map((roll) => containerTierForRoll(table, roll)))).toBe(1);
  });

  it('rolls each tier as often as its weight over all 256 tier rolls', () => {
    for (const container of CONTAINERS) {
      const table = containerTableByCode(container.code);
      const counts = TIER_INDICES.map(
        (tier) => allTierRolls.filter((roll) => containerTierForRoll(table, roll) === tier).length,
      );
      expect(counts, container.name).toEqual(container.tierWeights);
    }
  });

  it('packs threshold i at bit 9 * i', () => {
    expect(CONTAINER_THRESHOLD_BITS).toBe(9);
    expect(containerTableByCode(49).packedThresholds).toBe(
      64n | (176n << 9n) | (232n << 18n) | (252n << 27n) | (256n << 36n),
    );
  });

  it('unpacks the packed thresholds back into the five thresholds', () => {
    for (const table of containerTables()) {
      expect(unpackContainerThresholds(table.packedThresholds)).toEqual(table.thresholds);
    }
  });

  it('fits the packed thresholds into 45 bits', () => {
    for (const table of containerTables()) {
      expect(table.packedThresholds < 1n << 45n).toBe(true);
    }
  });

  it('rejects a tier roll outside 0 to 255', () => {
    const table = containerTableByCode(49);
    expect(() => containerTierForRoll(table, 256)).toThrow(RangeError);
    expect(() => containerTierForRoll(table, -1)).toThrow(RangeError);
    expect(() => containerTierForRoll(table, 0.5)).toThrow(RangeError);
  });

  it('rejects a code that is not a container', () => {
    expect(() => containerTableByCode(48)).toThrow(RangeError);
    expect(() => containerTableByCode(58)).toThrow(RangeError);
  });
});

describe('published container odds', () => {
  it('matches the expected coin values of PRD 10.3', () => {
    expect(CONTAINERS.map((container) => Math.round(containerExpectedCoins(container)))).toEqual([
      82, 107, 169, 169, 259, 343, 427, 736, 996,
    ]);
  });

  it('matches the map chances of PRD 10.3', () => {
    // The PRD prints one decimal. The Wooden Chest sits exactly on 3.125%, which
    // rounds either way, so compare within half of the last printed digit.
    const prdPercent = [2.0, 2.1, 3.1, 3.3, 4.3, 5.1, 5.9, 7.2, 7.8];
    CONTAINERS.forEach((container, index) => {
      const percent = containerMapChance(container) * 100;
      expect(
        Math.abs(percent - (prdPercent[index] ?? Number.NaN)),
        container.name,
      ).toBeLessThanOrEqual(0.05 + 1e-9);
    });
  });

  it('gives the map exactly a quarter of the Rare tier weight', () => {
    expect(containerMapChance(CONTAINERS[0] ?? { tierWeights: [0, 0, 0, 0, 0, 0] })).toBe(
      20 / 256 / 4,
    );
  });
});
