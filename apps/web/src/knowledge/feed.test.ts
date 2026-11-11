import {
  CONTENT_BASE_CODE,
  COSMETICS,
  cosmeticSku,
  fuelSku,
  vehicleByClass,
  vehicleSku,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { formatCoins } from '../lib/format.ts';
import { feedEntries, type FeedEvent } from './feed.ts';

const OTHER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SELF = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

let position = 0;

/** Places events one after the other in the chain, one block apart. */
function at<T extends object>(event: T, block = BigInt(++position), index = 0) {
  return { ...event, block, index, at: 1_000 + Number(block) * 12 };
}

function registered(player: string): FeedEvent {
  return at({ kind: 'registered' as const, player });
}

function requested(player: string, purchaseId: bigint, sku: number): FeedEvent {
  return at({ kind: 'purchaseRequested' as const, player, purchaseId, sku });
}

function finalized(player: string, purchaseId: bigint, success: boolean): FeedEvent {
  return at({ kind: 'purchaseFinalized' as const, player, purchaseId, success });
}

function exhibited(
  player: string,
  code: number,
  contentCode = 0,
  firstDiscovery = false,
): FeedEvent {
  return at({ kind: 'exhibited' as const, player, code, contentCode, firstDiscovery });
}

function texts(events: readonly FeedEvent[], wallet = SELF): string[] {
  return feedEntries(events, wallet, 50).map((entry) => entry.text);
}

describe('feedEntries', () => {
  it('announces a registration', () => {
    expect(texts([registered(OTHER)])).toEqual(['0x7099...79C8 joined the season.']);
    expect(texts([registered(SELF)])).toEqual(['You joined the season.']);
  });

  it('names the connected wallet "You" whatever the letter case', () => {
    expect(texts([registered(SELF.toLowerCase())])).toEqual(['You joined the season.']);
  });

  it('names a successful purchase by its item and never by its price', () => {
    const pickup = vehicleSku(2);
    const [text] = texts([requested(OTHER, 3n, pickup), finalized(OTHER, 3n, true)]);
    expect(text).toBe('0x7099...79C8 bought the Pickup.');
    const price = vehicleByClass(2).price;
    expect(text).not.toContain(String(price));
    expect(text).not.toContain(formatCoins(BigInt(price)));
    expect(text).not.toMatch(/coin/i);
  });

  it('leaves failed purchases and open requests out', () => {
    const pickup = vehicleSku(2);
    expect(texts([requested(OTHER, 1n, pickup), finalized(OTHER, 1n, false)])).toEqual([]);
    expect(texts([requested(OTHER, 2n, pickup)])).toEqual([]);
  });

  it('joins a finalization with the request of the same player and purchase id', () => {
    const events = [
      requested(OTHER, 0n, vehicleSku(2)),
      requested(SELF, 0n, vehicleSku(3)),
      finalized(SELF, 0n, true),
      finalized(OTHER, 0n, true),
    ];
    expect(texts(events)).toEqual([
      '0x7099...79C8 bought the Pickup.',
      `You bought the ${vehicleByClass(3).name}.`,
    ]);
  });

  it('waits with a purchase whose request has not been read yet', () => {
    expect(texts([finalized(OTHER, 9n, true)])).toEqual([]);
  });

  it('names fuel without an article and without the amount', () => {
    const events = [requested(SELF, 4n, fuelSku(2)), finalized(SELF, 4n, true)];
    expect(texts(events)).toEqual(['You bought Pickup fuel.']);
  });

  it('calls a magnet skin a magnet skin', () => {
    const skin = (name: string): number => {
      const cosmetic = COSMETICS.find((candidate) => candidate.name === name);
      if (cosmetic === undefined) throw new Error(`No cosmetic named ${name}.`);
      return cosmeticSku(cosmetic.id);
    };
    const events = [
      requested(SELF, 5n, skin('Neon')),
      finalized(SELF, 5n, true),
      requested(SELF, 6n, skin('Golden Magnet')),
      finalized(SELF, 6n, true),
    ];
    expect(texts(events)).toEqual([
      'You bought the Golden Magnet skin.',
      'You bought the Neon magnet skin.',
    ]);
  });

  it('names a museum registration by its public code only', () => {
    const [text] = texts([exhibited(OTHER, 16)]);
    expect(text).toBe('0x7099...79C8 registered the Wrench at the museum.');
    expect(text).not.toMatch(/\d+ (g|kg|coins|points)/);
  });

  it('names the content of an opened container with the container it came from', () => {
    expect(texts([exhibited(SELF, 49, CONTENT_BASE_CODE + 4)])).toEqual([
      'You registered the Copper Coins from a Tin Coin Box at the museum.',
    ]);
    expect(texts([exhibited(OTHER, 52, CONTENT_BASE_CODE)])).toEqual([
      '0x7099...79C8 registered the Soggy Letter from an Ammo Crate (steel, locked) at the museum.',
    ]);
  });

  it('gives a first discovery its own words', () => {
    expect(texts([exhibited(OTHER, 16, 0, true)])).toEqual([
      'First discovery! 0x7099...79C8 registered the Wrench at the museum.',
    ]);
    expect(texts([exhibited(SELF, 16, 0, true)])).toEqual([
      'First discovery! You registered the Wrench at the museum.',
    ]);
  });

  it('leaves out an exhibit that held nothing', () => {
    expect(texts([exhibited(OTHER, 0)])).toEqual([]);
  });

  it('names a claimed mission by its title with its public reward', () => {
    const claim = at({
      kind: 'missionClaimed' as const,
      player: OTHER,
      day: 0,
      missionIndex: 1,
      reward: 300n,
    });
    expect(texts([claim])).toEqual([
      '0x7099...79C8 completed "Cast in two different lakes" and earned 300 coins.',
    ]);
    // Day 1, index 1: mission (1 + 2) mod 6.
    const own = { ...claim, player: SELF, day: 1, missionIndex: 1, reward: 2_000n };
    expect(texts([own])).toEqual([
      'You completed "Complete 3 round trips to a lake and back" and earned 2,000 coins.',
    ]);
  });

  it('lists the newest first, by block and then by position in the block', () => {
    const events = [
      at({ kind: 'registered' as const, player: OTHER }, 10n, 0),
      at({ kind: 'registered' as const, player: SELF }, 12n, 0),
      at(
        {
          kind: 'exhibited' as const,
          player: OTHER,
          code: 16,
          contentCode: 0,
          firstDiscovery: false,
        },
        12n,
        3,
      ),
      at(
        {
          kind: 'exhibited' as const,
          player: SELF,
          code: 1,
          contentCode: 0,
          firstDiscovery: false,
        },
        11n,
        0,
      ),
    ];
    const entries = feedEntries(events, SELF, 10);
    expect(entries.map((entry) => entry.key)).toEqual(['12-3', '12-0', '11-0', '10-0']);
    expect(entries.map((entry) => entry.at)).toEqual([1_144, 1_144, 1_132, 1_120]);
  });

  it('keeps the newest entries up to the limit', () => {
    const events = Array.from({ length: 5 }, (_, slot) =>
      at({ kind: 'registered' as const, player: OTHER }, BigInt(100 + slot)),
    );
    expect(feedEntries(events, SELF, 2).map((entry) => entry.key)).toEqual(['104-0', '103-0']);
  });
});
