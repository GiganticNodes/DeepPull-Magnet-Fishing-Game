import { describe, expect, it } from 'vitest';

import { anglerName, formatCount, publicityWarning, registeredText } from './exhibit-text.ts';

const WRENCH = 16;
const TIN_COIN_BOX = 49;
const COPPER_COINS = 105;

describe('registeredText', () => {
  it('names the find with its points', () => {
    expect(
      registeredText({
        recordId: 1n,
        code: WRENCH,
        contentCode: 0,
        award: { points: 2, firstDiscovery: false },
      }),
    ).toBe('Registered: Wrench. +2 points.');
  });

  it('celebrates a first discovery of the season', () => {
    expect(
      registeredText({
        recordId: 1n,
        code: TIN_COIN_BOX,
        contentCode: COPPER_COINS,
        award: { points: 24, firstDiscovery: true },
      }),
    ).toBe(
      'Registered: Tin Coin Box with Copper Coins. +24 points, and a plaque: you found it first this season!',
    );
  });

  it('says why a known find earns nothing', () => {
    expect(
      registeredText({
        recordId: 1n,
        code: WRENCH,
        contentCode: 0,
        award: { points: 0, firstDiscovery: false },
      }),
    ).toBe('Registered: Wrench. It was in your collection already, so no new points.');
  });

  it('names the find without points when somebody else finished the registration', () => {
    expect(registeredText({ recordId: 1n, code: WRENCH, contentCode: 0, award: undefined })).toBe(
      'Registered: Wrench.',
    );
    expect(registeredText(undefined)).toBe('Your find is registered.');
  });

  it('says so when the record held nothing', () => {
    expect(registeredText({ recordId: 1n, code: 0, contentCode: 0, award: undefined })).toBe(
      'The curator found nothing in this catch to register.',
    );
  });
});

describe('anglerName', () => {
  const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
  const RIVAL = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

  it('shortens the address and marks the player, whatever the letter case', () => {
    expect(anglerName(RIVAL, ME)).toBe('0x3C44...93BC');
    expect(anglerName(ME.toLowerCase() as `0x${string}`, ME)).toBe('0x7099...79c8 (you)');
  });
});

describe('formatCount', () => {
  it('separates thousands', () => {
    expect(formatCount(3312)).toBe('3,312');
    expect(formatCount(0)).toBe('0');
  });
});

describe('publicityWarning', () => {
  it('names what everybody will see: the find, the lake, and the cell', () => {
    expect(publicityWarning('Wrench', 3, 25)).toBe(
      'Registering is public: everybody will see that you found the Wrench in City River, at cell B3.',
    );
  });
});
