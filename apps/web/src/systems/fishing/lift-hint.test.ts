import { magnetCapacityGrams } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  HEAVY_HINT_SHARE,
  heavyShare,
  liftHint,
  liftHintLine,
  nextLiftUpgrade,
  type LiftKit,
} from './lift-hint.ts';

/** A new player: the rope magnet at level 1 and the shortest cable. */
const STARTER: LiftKit = { magnetLevel: [1, 0, 0, 0], cableLevel: 1 };

describe('heavyShare', () => {
  it('reads the published tables: light at the pond, heavy at the quarry', () => {
    const rope = magnetCapacityGrams(1, 1);
    expect(heavyShare(1, rope, 1)).toBeLessThan(HEAVY_HINT_SHARE);
    expect(heavyShare(4, rope, 1)).toBeGreaterThan(0.9);
    // The crane lifts nearly everything the quarry holds.
    expect(heavyShare(4, magnetCapacityGrams(4, 1), 3)).toBeLessThan(0.05);
  });

  it('falls as the magnet grows', () => {
    const shares = ([1, 2, 3] as const).map((level) =>
      heavyShare(3, magnetCapacityGrams(2, level), 2),
    );
    expect(shares[0]).toBeGreaterThan(shares[2] ?? 1);
  });
});

describe('liftHint', () => {
  it('stays quiet at the starter lake', () => {
    expect(liftHint(1, STARTER, 1)).toBeUndefined();
  });

  it('names the vehicle that opens a heavy lake to a new player', () => {
    const river = liftHint(3, STARTER, 1);
    expect(river?.upgrade).toEqual({ kind: 'vehicle', toolClass: 3 });
    // The heavy truck already lifts half of Quarry Lake; the crane truck nearly all of it.
    expect(liftHint(4, STARTER, 1)?.upgrade).toEqual({ kind: 'vehicle', toolClass: 3 });
    if (river === undefined) throw new Error('No hint at City River.');
    expect(liftHintLine(river, 1)).toBe(
      'Most finds here are too heavy: the Heavy truck lifts more',
    );
  });

  it('names a level of the magnet in hand when that is enough', () => {
    const hint = liftHint(2, STARTER, 1);
    expect(hint?.upgrade).toEqual({ kind: 'level', toolClass: 1, level: 3 });
    if (hint === undefined) throw new Error('No hint at Forest Lake.');
    expect(liftHintLine(hint, 1)).toBe(
      'Most finds here are too heavy for this Rope magnet: level 3 lifts more',
    );
  });

  it('points to an owned vehicle before one to buy', () => {
    const kit: LiftKit = { magnetLevel: [3, 1, 1, 0], cableLevel: 3 };
    // The pickup's winch at level 1 still leaves most of City River on the bottom.
    expect(nextLiftUpgrade(3, kit, 2)).toEqual({ kind: 'level', toolClass: 2, level: 2 });
    const hint = liftHint(3, kit, 1);
    if (hint === undefined) throw new Error('No hint for the rope at City River.');
    expect(liftHintLine(hint, 1)).toBe(
      'Most finds here are too heavy: your Heavy truck lifts more',
    );
  });

  it('never names a vehicle the lake does not allow', () => {
    // Forest Lake takes the starter car and the pickup only.
    const pickup: LiftKit = { magnetLevel: [3, 1, 0, 0], cableLevel: 2 };
    expect(liftHint(2, pickup, 2)).toBeUndefined();
    expect(nextLiftUpgrade(2, { magnetLevel: [3, 3, 0, 0], cableLevel: 3 }, 2)).toBeUndefined();
  });

  it('gives nothing for a magnet the player does not own', () => {
    expect(liftHint(3, STARTER, 2)).toBeUndefined();
  });
});
