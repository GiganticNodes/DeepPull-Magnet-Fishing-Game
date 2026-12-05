import {
  BOMB_KIT_SKU,
  COSMETICS,
  SKU_FAMILY,
  cableSku,
  cargoSku,
  cosmeticSku,
  detectorSku,
  fuelSku,
  magnetSku,
  permitSku,
  shopItemBySku,
  vehicleSku,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  missingFuel,
  offerFor,
  offerState,
  offersOf,
  shortOfCheapest,
  tankShare,
  type Shopper,
} from './shop-offers.ts';

/** A player right after registration. */
const NEWCOMER: Shopper = {
  magnetLevel: [1, 0, 0, 0],
  cargoLevel: [1, 1, 1, 1],
  fuel: [0, 0, 0, 0],
  cableLevel: 1,
  lakePermits: 0b0001,
  detectorLevel: 0,
  bombKit: false,
  cosmeticsOwned: 0n,
};

function stateOf(shopper: Shopper, sku: number) {
  return offerState(shopper, shopItemBySku(sku));
}

describe('offerState', () => {
  it('sells magnet levels in order, for owned magnets only', () => {
    expect(stateOf(NEWCOMER, magnetSku(1, 2))).toBe('available');
    expect(stateOf(NEWCOMER, magnetSku(1, 3))).toBe('locked');
    expect(stateOf(NEWCOMER, magnetSku(2, 2))).toBe('locked');
    const upgraded = { ...NEWCOMER, magnetLevel: [2, 0, 0, 0] };
    expect(stateOf(upgraded, magnetSku(1, 2))).toBe('owned');
    expect(stateOf(upgraded, magnetSku(1, 3))).toBe('available');
  });

  it('sells a vehicle once, after the class below it', () => {
    expect(stateOf(NEWCOMER, vehicleSku(2))).toBe('available');
    expect(stateOf(NEWCOMER, vehicleSku(3))).toBe('locked');
    const pickupOwner = { ...NEWCOMER, magnetLevel: [1, 1, 0, 0] };
    expect(stateOf(pickupOwner, vehicleSku(2))).toBe('owned');
    expect(stateOf(pickupOwner, vehicleSku(3))).toBe('available');
  });

  it('sells cable levels in order', () => {
    expect(stateOf(NEWCOMER, cableSku(2))).toBe('available');
    expect(stateOf(NEWCOMER, cableSku(3))).toBe('locked');
    expect(stateOf({ ...NEWCOMER, cableLevel: 3 }, cableSku(3))).toBe('owned');
  });

  it('sells every permit the player does not hold', () => {
    expect(stateOf(NEWCOMER, permitSku(2))).toBe('available');
    expect(stateOf(NEWCOMER, permitSku(4))).toBe('available');
    expect(stateOf({ ...NEWCOMER, lakePermits: 0b1001 }, permitSku(4))).toBe('owned');
  });

  it('sells cargo levels in order, for owned vehicles only', () => {
    expect(stateOf(NEWCOMER, cargoSku(1, 2))).toBe('available');
    expect(stateOf(NEWCOMER, cargoSku(1, 3))).toBe('locked');
    expect(stateOf(NEWCOMER, cargoSku(2, 2))).toBe('locked');
    expect(stateOf({ ...NEWCOMER, cargoLevel: [3, 1, 1, 1] }, cargoSku(1, 3))).toBe('owned');
  });

  it('sells detector levels in order and the bomb kit once', () => {
    expect(stateOf(NEWCOMER, detectorSku(1))).toBe('available');
    expect(stateOf(NEWCOMER, detectorSku(2))).toBe('locked');
    expect(stateOf({ ...NEWCOMER, detectorLevel: 1 }, detectorSku(1))).toBe('owned');
    expect(stateOf(NEWCOMER, BOMB_KIT_SKU)).toBe('available');
    expect(stateOf({ ...NEWCOMER, bombKit: true }, BOMB_KIT_SKU)).toBe('owned');
  });

  it('sells fuel for owned vehicles until the tank is full', () => {
    expect(stateOf(NEWCOMER, fuelSku(2))).toBe('locked');
    const pickupOwner = { ...NEWCOMER, magnetLevel: [1, 1, 0, 0], fuel: [0, 150, 0, 0] };
    expect(stateOf(pickupOwner, fuelSku(2))).toBe('available');
    expect(stateOf({ ...pickupOwner, fuel: [0, 200, 0, 0] }, fuelSku(2))).toBe('owned');
  });

  it('sells a cosmetic once, and a paint only for an owned vehicle', () => {
    const hat = COSMETICS.find((cosmetic) => cosmetic.category === 'hat');
    const truckPaint = COSMETICS.find(
      (cosmetic) => cosmetic.category === 'paint' && cosmetic.vehicleClass === 3,
    );
    if (hat === undefined || truckPaint === undefined) throw new Error('Cosmetics are missing.');
    expect(stateOf(NEWCOMER, cosmeticSku(hat.id))).toBe('available');
    expect(
      stateOf({ ...NEWCOMER, cosmeticsOwned: 1n << BigInt(hat.id) }, cosmeticSku(hat.id)),
    ).toBe('owned');
    expect(stateOf(NEWCOMER, cosmeticSku(truckPaint.id))).toBe('locked');
    expect(stateOf({ ...NEWCOMER, magnetLevel: [1, 1, 1, 0] }, cosmeticSku(truckPaint.id))).toBe(
      'available',
    );
  });
});

describe('offers', () => {
  it('prices an upgrade as one unit', () => {
    const offer = offerFor(NEWCOMER, shopItemBySku(magnetSku(1, 2)));
    expect(offer).toMatchObject({ quantity: 1, price: 80, state: 'available' });
  });

  it('prices fuel as the units that fill the tank', () => {
    const pickupOwner = { ...NEWCOMER, magnetLevel: [1, 1, 0, 0], fuel: [0, 150, 0, 0] };
    expect(missingFuel(pickupOwner, 2)).toBe(50);
    expect(offerFor(pickupOwner, shopItemBySku(fuelSku(2)))).toMatchObject({
      quantity: 50,
      price: 50,
      state: 'available',
    });
    expect(tankShare(pickupOwner, 2)).toBe(0.75);
    expect(tankShare(pickupOwner, 1)).toBe(1);
  });

  it('lists the families of a counter in catalog order', () => {
    const permits = offersOf(NEWCOMER, [SKU_FAMILY.permit]);
    expect(permits.map((offer) => offer.item.label)).toEqual([
      'Forest Lake permit',
      'City River permit',
      'Quarry Lake permit',
    ]);
    expect(permits.map((offer) => offer.price)).toEqual([450, 700, 2_800]);
    const ladders = offersOf(NEWCOMER, [SKU_FAMILY.vehicle, SKU_FAMILY.cable]);
    expect(ladders).toHaveLength(5);
  });
});

describe('shortOfCheapest', () => {
  const stall = COSMETICS.filter((cosmetic) => cosmetic.seller === 'streetVendor').map((cosmetic) =>
    offerFor(NEWCOMER, shopItemBySku(cosmeticSku(cosmetic.id))),
  );

  it('says how far the 50 starting coins are from the cheapest item of the stall', () => {
    // The Bucket Hat is the cheapest at 500 coins (PRD 8.18).
    expect(Math.min(...stall.map((offer) => offer.price))).toBe(500);
    expect(shortOfCheapest(stall, 50n)).toBe(450n);
    expect(shortOfCheapest(stall, 499n)).toBe(1n);
  });

  it('stays quiet once one item is affordable, or while the balance is unknown', () => {
    expect(shortOfCheapest(stall, 500n)).toBeUndefined();
    expect(shortOfCheapest(stall, 10_000n)).toBeUndefined();
    expect(shortOfCheapest(stall, undefined)).toBeUndefined();
    expect(shortOfCheapest([], 0n)).toBeUndefined();
  });

  it('leaves out what is owned or locked', () => {
    const hatOwner: Shopper = { ...NEWCOMER, cosmeticsOwned: 1n << 1n };
    const offers = COSMETICS.filter((cosmetic) => cosmetic.seller === 'streetVendor').map(
      (cosmetic) => offerFor(hatOwner, shopItemBySku(cosmeticSku(cosmetic.id))),
    );
    // The Bucket Hat (id 1) is owned: the Rubber Boots at 600 are the cheapest left.
    expect(shortOfCheapest(offers, 50n)).toBe(550n);
    const paints = offersOf(NEWCOMER, [SKU_FAMILY.cosmetic]).filter(
      (offer) => offer.state === 'locked',
    );
    expect(paints.length).toBeGreaterThan(0);
    expect(shortOfCheapest(paints, 0n)).toBeUndefined();
  });
});
