import type { PerTier, TierIndex } from './types.ts';

export interface Tier {
  readonly index: TierIndex;
  readonly name: string;
  /** Display color name. The UI maps it to its palette and adds a shape and a label. */
  readonly color: 'gray' | 'white' | 'green' | 'blue' | 'purple' | 'gold';
  /** Sale value of a class 1 direct item of this tier (PRD 9.1). */
  readonly itemBaseValue: number;
  /** Coin value of a container content of this tier (PRD 9.1). */
  readonly contentValue: number;
  /** Museum points for a direct item or a container content of this tier (PRD 8.13). */
  readonly museumPoints: number;
  /** Museum bonus for registering every direct item of this tier (PRD 8.13). */
  readonly setBonus: number;
}

export const TIER = {
  junk: 0,
  common: 1,
  uncommon: 2,
  rare: 3,
  epic: 4,
  legendary: 5,
} as const satisfies Record<string, TierIndex>;

export const TIERS: PerTier<Tier> = [
  {
    index: 0,
    name: 'Junk',
    color: 'gray',
    itemBaseValue: 2,
    contentValue: 5,
    museumPoints: 1,
    setBonus: 20,
  },
  {
    index: 1,
    name: 'Common',
    color: 'white',
    itemBaseValue: 8,
    contentValue: 25,
    museumPoints: 2,
    setBonus: 30,
  },
  {
    index: 2,
    name: 'Uncommon',
    color: 'green',
    itemBaseValue: 25,
    contentValue: 80,
    museumPoints: 5,
    setBonus: 50,
  },
  {
    index: 3,
    name: 'Rare',
    color: 'blue',
    itemBaseValue: 80,
    contentValue: 300,
    museumPoints: 15,
    setBonus: 100,
  },
  {
    index: 4,
    name: 'Epic',
    color: 'purple',
    itemBaseValue: 300,
    contentValue: 1_200,
    museumPoints: 50,
    setBonus: 200,
  },
  {
    index: 5,
    name: 'Legendary',
    color: 'gold',
    itemBaseValue: 1_200,
    contentValue: 5_000,
    museumPoints: 200,
    setBonus: 500,
  },
];
