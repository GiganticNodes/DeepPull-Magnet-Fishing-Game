import { describe, expect, it } from 'vitest';

import {
  anglerName,
  findTag,
  formatCount,
  publicityWarning,
  registerLead,
} from './exhibit-text.ts';

const WRENCH = 16;
const TIN_COIN_BOX = 49;
const COPPER_COINS = 105;

describe('findTag', () => {
  it('hangs the find on a tag with its points and tier', () => {
    expect(
      findTag({
        recordId: 1n,
        code: WRENCH,
        contentCode: 0,
        award: { points: 2, firstDiscovery: false },
      }),
    ).toEqual({ title: 'Wrench', points: 2, tier: 'common', firstDiscovery: false });
  });

  it('names a container with its content and takes the tier of the content', () => {
    expect(
      findTag({
        recordId: 1n,
        code: TIN_COIN_BOX,
        contentCode: COPPER_COINS,
        award: { points: 24, firstDiscovery: true },
      }),
    ).toEqual({
      title: 'Tin Coin Box with Copper Coins',
      points: 24,
      tier: 'common',
      firstDiscovery: true,
    });
  });

  it('keeps a known find on its tag, with no new points', () => {
    expect(
      findTag({
        recordId: 1n,
        code: WRENCH,
        contentCode: 0,
        award: { points: 0, firstDiscovery: false },
      })?.points,
    ).toBe(0);
  });

  it('hangs no tag when the award was not read or the catch held nothing', () => {
    expect(
      findTag({ recordId: 1n, code: WRENCH, contentCode: 0, award: undefined }),
    ).toBeUndefined();
    expect(
      findTag({
        recordId: 1n,
        code: 0,
        contentCode: 0,
        award: { points: 0, firstDiscovery: false },
      }),
    ).toBeUndefined();
    expect(findTag(undefined)).toBeUndefined();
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
      'Everybody will see that the Wrench came from City River, cell B3.',
    );
  });
});

describe('registerLead', () => {
  it('says the find goes to the museum and the points its new entries earn', () => {
    expect(registerLead('Old Dagger', 15)).toBe(
      'Register the Old Dagger at the museum: +15 museum points.',
    );
    expect(registerLead('Bottle Caps', 1)).toBe(
      'Register the Bottle Caps at the museum: +1 museum point.',
    );
    expect(registerLead('Meteorite Fragment', 1200)).toBe(
      'Register the Meteorite Fragment at the museum: +1,200 museum points.',
    );
  });

  it('says when the collection holds the find already', () => {
    expect(registerLead('Horseshoe', 0)).toBe(
      'Register the Horseshoe at the museum. It is in your collection already: no new points.',
    );
  });

  it('names only the museum while the collection is read', () => {
    expect(registerLead('Horseshoe', undefined)).toBe('Register the Horseshoe at the museum.');
  });
});
