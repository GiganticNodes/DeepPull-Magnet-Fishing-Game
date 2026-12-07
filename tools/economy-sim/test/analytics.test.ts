import {
  magnetCapacityGrams,
  type LakeId,
  type MagnetLevel,
  type ToolClass,
  type ZoneId,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  ZONE_CELLS,
  castOutcome,
  fishingBlend,
  fishingIncomePerMinute,
  reachableZones,
  roundTripRate,
  zonesByValue,
} from '../src/analytics.ts';

interface Stage {
  readonly label: string;
  readonly lakeId: LakeId;
  readonly zone: ZoneId;
  readonly toolClass: ToolClass;
  readonly level: MagnetLevel;
  /** Empty, Stuck, Hazard, Caught in percent, then coins per cast: PRD section 9.3. */
  readonly prd: readonly [number, number, number, number, number];
}

const PRD_STAGES: readonly Stage[] = [
  {
    label: 'Start, rope level 1, Village Pond Shore',
    lakeId: 1,
    zone: 0,
    toolClass: 1,
    level: 1,
    prd: [13, 16, 2, 69, 63.5],
  },
  {
    label: 'Rope level 3, Village Pond Mid',
    lakeId: 1,
    zone: 1,
    toolClass: 1,
    level: 3,
    prd: [12, 22, 4, 62, 75.3],
  },
  {
    label: 'Pickup level 3, Forest Lake Deep',
    lakeId: 2,
    zone: 2,
    toolClass: 2,
    level: 3,
    prd: [10, 0, 6, 84, 244.5],
  },
  {
    label: 'Pickup level 3, City River Deep',
    lakeId: 3,
    zone: 2,
    toolClass: 2,
    level: 3,
    prd: [13, 54, 2, 31, 108.7],
  },
  {
    label: 'Heavy truck level 3, City River Deep',
    lakeId: 3,
    zone: 2,
    toolClass: 3,
    level: 3,
    prd: [13, 22, 2, 63, 396.7],
  },
  {
    label: 'Crane level 1, Quarry Lake Deep',
    lakeId: 4,
    zone: 2,
    toolClass: 4,
    level: 1,
    prd: [13, 5, 4, 78, 558.9],
  },
  {
    label: 'Crane level 3, Quarry Lake Deep',
    lakeId: 4,
    zone: 2,
    toolClass: 4,
    level: 3,
    prd: [13, 0, 4, 84, 1_094.7],
  },
];

describe('castOutcome', () => {
  it.each(PRD_STAGES)('matches PRD 9.3 for: $label', (stage) => {
    const outcome = castOutcome(
      stage.lakeId,
      stage.zone,
      magnetCapacityGrams(stage.toolClass, stage.level),
    );
    const [empty, stuck, hazard, caught, coins] = stage.prd;
    // The PRD prints whole percent and one decimal of coins.
    expect(Math.abs(outcome.empty * 100 - empty)).toBeLessThanOrEqual(0.6);
    expect(Math.abs(outcome.stuck * 100 - stuck)).toBeLessThanOrEqual(0.6);
    expect(Math.abs(outcome.hazard * 100 - hazard)).toBeLessThanOrEqual(0.6);
    expect(Math.abs(outcome.caught * 100 - caught)).toBeLessThanOrEqual(0.6);
    expect(Math.abs(outcome.coins - coins)).toBeLessThanOrEqual(0.05);
  });

  it('splits every cast into Empty, Stuck, Hazard, or Caught', () => {
    for (const stage of PRD_STAGES) {
      const outcome = castOutcome(
        stage.lakeId,
        stage.zone,
        magnetCapacityGrams(stage.toolClass, stage.level),
      );
      expect(outcome.empty + outcome.stuck + outcome.hazard + outcome.caught).toBeCloseTo(1, 12);
    }
  });

  it('never gets stuck when the tool lifts everything the lake holds', () => {
    expect(castOutcome(2, 2, magnetCapacityGrams(2, 3)).stuck).toBe(0);
  });

  it('catches nothing and earns nothing with a capacity of zero', () => {
    const outcome = castOutcome(1, 0, 0);
    expect(outcome.caught).toBe(0);
    expect(outcome.hazard).toBe(0);
    expect(outcome.coins).toBe(0);
    expect(outcome.cargoGrams).toBe(0);
    expect(outcome.stuck).toBeCloseTo(1 - outcome.empty, 12);
  });

  it('counts 30.9 percent of Shore cells as valuable whatever the tool', () => {
    expect((castOutcome(1, 0, 0).valuableChance * 100).toFixed(1)).toBe('30.9');
    expect((castOutcome(4, 0, 1_500_000).valuableChance * 100).toFixed(1)).toBe('30.9');
  });

  it('earns the valuable share of the coins from valuable cells', () => {
    const outcome = castOutcome(3, 2, magnetCapacityGrams(4, 3));
    expect(outcome.valuableCoins).toBeGreaterThan(0);
    expect(outcome.valuableCoins).toBeLessThan(outcome.coins + 300);
  });

  it('returns the same object for the same arguments', () => {
    expect(castOutcome(1, 0, 2_000)).toBe(castOutcome(1, 0, 2_000));
  });
});

describe('zones', () => {
  it('lists 80 Shore, 48 Mid, and 16 Deep cells in ascending order', () => {
    expect(ZONE_CELLS.map((cells) => cells.length)).toEqual([80, 48, 16]);
    for (const cells of ZONE_CELLS) {
      expect(cells).toEqual([...cells].sort((a, b) => a - b));
    }
  });

  it('reaches Shore and Mid with cable level 1 and Deep from level 2, walking the bank (ADR 0016)', () => {
    expect(reachableZones(1)).toEqual([0, 1]);
    expect(reachableZones(2)).toEqual([0, 1, 2]);
    expect(reachableZones(3)).toEqual([0, 1, 2]);
  });

  it('orders the reachable zones by expected coins, best first', () => {
    expect(zonesByValue(4, 3, 1_500_000)).toEqual([2, 1, 0]);
    // Cable level 1 reaches Shore and Mid from the bank (ADR 0016).
    expect(zonesByValue(4, 1, 1_500_000)).toEqual([1, 0]);
  });
});

describe('fishingIncomePerMinute', () => {
  it('earns 206.1 coins per minute at the start, as the reference prints', () => {
    // The rope already reaches Mid from the bank, which pays more than Shore (ADR 0016).
    expect(fishingIncomePerMinute(1, 1, 2_000, 1).toFixed(1)).toBe('206.1');
  });

  it('earns 3,285 coins per minute with the level 3 crane at Quarry Lake, as the reference prints', () => {
    // Every cast goes to the Deep zone: no cell cooldown spreads casts over the lake (ADR 0015).
    // The reference prints 3284.8 with the 20 s crane cycle (ADR 0020): its sampled cells differ
    // in the last digits, twice as much as at the old 40 s cycle, so the check allows 1 coin.
    expect(Math.abs(fishingIncomePerMinute(4, 4, 1_500_000, 3) - 3_284.8)).toBeLessThan(1);
  });
});

describe('roundTripRate', () => {
  const trip = {
    tripSeconds: 120,
    fuelCoins: 0,
    cargoCapacityGrams: 15_000,
    maxFillMinutes: 25,
  };

  it('spreads the income of one full hold over fishing and driving', () => {
    const blend = fishingBlend(1, 1, 2_000, 1);
    const fillMinutes = Math.min(15_000 / blend.gramsPerMinute, 25);
    expect(roundTripRate(1, 1, 2_000, 1, trip)).toBeCloseTo(
      (blend.coinsPerMinute * fillMinutes) / (fillMinutes + 2),
      9,
    );
  });

  it('earns less than fishing alone and less again when fuel costs coins', () => {
    const rate = roundTripRate(1, 1, 2_000, 1, trip);
    expect(rate).toBeLessThan(fishingIncomePerMinute(1, 1, 2_000, 1));
    expect(roundTripRate(1, 1, 2_000, 1, { ...trip, fuelCoins: 50 })).toBeLessThan(rate);
  });

  it('rates the level 3 crane at Quarry Lake above the starting rope at Village Pond', () => {
    const crane = roundTripRate(4, 4, 1_500_000, 3, {
      ...trip,
      tripSeconds: 225,
      fuelCoins: 400,
      cargoCapacityGrams: 2_000_000,
    });
    expect(crane).toBeGreaterThan(roundTripRate(1, 1, 2_000, 1, trip));
  });
});
