import { COSMETIC_SLOT_BITS, COSMETIC_SLOTS, COSMETICS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  cosmeticById,
  equippedOf,
  ownsCosmetic,
  slotLabel,
  slotOptions,
  wardrobeSlots,
} from './cosmetics.ts';

/** An owned mask from cosmetic ids. */
function maskOf(...ids: number[]): bigint {
  return ids.reduce((mask, id) => mask | (1n << BigInt(id)), 0n);
}

/** An equipped word from `[slot, cosmeticId]` pairs. */
function wordOf(...pairs: (readonly [number, number])[]): bigint {
  return pairs.reduce(
    (word, [slot, id]) => word | (BigInt(id) << BigInt(slot * COSMETIC_SLOT_BITS)),
    0n,
  );
}

const EVERYTHING = maskOf(...COSMETICS.map((cosmetic) => cosmetic.id));

function cosmeticOf(predicate: (id: number) => boolean): number {
  const found = COSMETICS.find((cosmetic) => predicate(cosmetic.id));
  if (found === undefined) throw new Error('A cosmetic is missing.');
  return found.id;
}

const STARTER_PAINT = cosmeticOf((id) => {
  const cosmetic = cosmeticById(id);
  return cosmetic?.category === 'paint' && cosmetic.vehicleClass === 1;
});
const PICKUP_PAINT = cosmeticOf((id) => {
  const cosmetic = cosmeticById(id);
  return cosmetic?.category === 'paint' && cosmetic.vehicleClass === 2;
});
const STICKER = cosmeticOf((id) => cosmeticById(id)?.category === 'sticker');
const HAT = cosmeticOf((id) => cosmeticById(id)?.category === 'hat');

describe('equippedOf', () => {
  it('decodes the first and the last slot of the packed word', () => {
    const slots = equippedOf(wordOf([0, 3], [4, 10], [11, 30]));
    expect(slots).toHaveLength(COSMETIC_SLOTS.length);
    expect(slots[0]).toBe(3);
    expect(slots[4]).toBe(10);
    expect(slots[11]).toBe(30);
    expect(slots.filter((id) => id !== 0)).toEqual([3, 10, 30]);
  });

  it('reads five bits per slot and nothing above the twelfth slot', () => {
    const full = (1n << BigInt(COSMETIC_SLOTS.length * COSMETIC_SLOT_BITS)) - 1n;
    expect(equippedOf(full | (0b1111n << 60n))).toEqual(
      Array.from({ length: COSMETIC_SLOTS.length }, () => 31),
    );
    expect(equippedOf(0n)).toEqual(Array.from({ length: COSMETIC_SLOTS.length }, () => 0));
  });
});

describe('ownsCosmetic', () => {
  it('reads the bit of the cosmetic id', () => {
    const owned = maskOf(HAT, STICKER);
    expect(ownsCosmetic(owned, HAT)).toBe(true);
    expect(ownsCosmetic(owned, STICKER)).toBe(true);
    expect(ownsCosmetic(owned, PICKUP_PAINT)).toBe(false);
  });

  it('never counts "Nothing" or an id outside the catalog as owned', () => {
    expect(ownsCosmetic(1n, 0)).toBe(false);
    expect(ownsCosmetic(1n << 31n, 31)).toBe(false);
  });
});

describe('slotOptions', () => {
  it('offers a paint only in the slot of its own vehicle', () => {
    const owned = maskOf(STARTER_PAINT, PICKUP_PAINT);
    const offeredIn = COSMETIC_SLOTS.filter((slot) =>
      slotOptions(slot.slot, owned).some((cosmetic) => cosmetic.id === PICKUP_PAINT),
    ).map((slot) => slot.slot);
    expect(offeredIn).toEqual([4]);
    expect(slotOptions(3, owned).map((cosmetic) => cosmetic.id)).toEqual([STARTER_PAINT]);
  });

  it('offers a sticker on every vehicle', () => {
    const offeredIn = COSMETIC_SLOTS.filter((slot) =>
      slotOptions(slot.slot, maskOf(STICKER)).some((cosmetic) => cosmetic.id === STICKER),
    ).map((slot) => slot.slot);
    expect(offeredIn).toEqual([7, 8, 9, 10]);
  });

  it('offers nothing that is not owned', () => {
    expect(COSMETIC_SLOTS.map((slot) => slotOptions(slot.slot, 0n))).toEqual(
      COSMETIC_SLOTS.map(() => []),
    );
    const owned = maskOf(HAT);
    expect(slotOptions(0, owned).map((cosmetic) => cosmetic.id)).toEqual([HAT]);
    expect(COSMETIC_SLOTS.slice(1).flatMap((slot) => slotOptions(slot.slot, owned))).toEqual([]);
  });

  it('offers nothing for a slot the contract does not know', () => {
    expect(slotOptions(COSMETIC_SLOTS.length, EVERYTHING)).toEqual([]);
  });

  it('matches the slot masks the contract checks (CosmeticDoesNotFit)', () => {
    // `Catalog.cosmeticSlotMask`: hats slot 0, vests 1, boots 2, paint 3 to 6 by vehicle,
    // stickers 7 to 10, magnet skins 11.
    const expected = (id: number): number => {
      const cosmetic = cosmeticById(id);
      switch (cosmetic?.category) {
        case 'hat':
          return 1 << 0;
        case 'vest':
          return 1 << 1;
        case 'boots':
          return 1 << 2;
        case 'paint':
          return 1 << (2 + (cosmetic.vehicleClass ?? 0));
        case 'sticker':
          return 0b1111 << 7;
        case 'magnetSkin':
          return 1 << 11;
        case undefined:
          return 0;
      }
    };
    for (const cosmetic of COSMETICS) {
      const mask = COSMETIC_SLOTS.filter((slot) =>
        slotOptions(slot.slot, EVERYTHING).some((option) => option.id === cosmetic.id),
      ).reduce((bits, slot) => bits | (1 << slot.slot), 0);
      expect(mask, cosmetic.name).toBe(expected(cosmetic.id));
    }
  });
});

describe('wardrobeSlots', () => {
  it('shows the paint and sticker slots of owned vehicles only', () => {
    const newcomer = { magnetLevel: [1, 0, 0, 0], cosmeticsEquipped: 0n };
    expect(wardrobeSlots(newcomer).map((slot) => slot.slot)).toEqual([0, 1, 2, 3, 7, 11]);
    const pickupOwner = { magnetLevel: [3, 1, 0, 0], cosmeticsEquipped: 0n };
    expect(wardrobeSlots(pickupOwner).map((slot) => slot.slot)).toEqual([0, 1, 2, 3, 4, 7, 8, 11]);
  });

  it('keeps a slot that shows something, so it can be emptied', () => {
    const player = { magnetLevel: [1, 0, 0, 0], cosmeticsEquipped: wordOf([10, STICKER]) };
    expect(wardrobeSlots(player).map((slot) => slot.slot)).toEqual([0, 1, 2, 3, 7, 10, 11]);
  });
});

describe('slotLabel', () => {
  it('names a slot by what it holds and, for paint and stickers, by its vehicle', () => {
    expect(COSMETIC_SLOTS.map((slot) => slotLabel(slot))).toEqual([
      'Hat',
      'Vest',
      'Boots',
      'Starter car paint',
      'Pickup paint',
      'Heavy truck paint',
      'Crane truck paint',
      'Starter car sticker',
      'Pickup sticker',
      'Heavy truck sticker',
      'Crane truck sticker',
      'Magnet skin',
    ]);
  });
});

describe('cosmeticById', () => {
  it('finds every cosmetic by its id and nothing for 0', () => {
    for (const cosmetic of COSMETICS) expect(cosmeticById(cosmetic.id)).toBe(cosmetic);
    expect(cosmeticById(0)).toBeUndefined();
    expect(cosmeticById(COSMETICS.length + 1)).toBeUndefined();
  });
});
