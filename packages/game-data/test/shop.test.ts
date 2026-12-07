import { describe, expect, it } from 'vitest';

import {
  BOMB_KIT_PRICE,
  BOMB_KIT_SKU,
  FUEL_PRICE_PER_UNIT,
  MAIN_PROGRESSION,
  RETIRED_SKU_FAMILIES,
  SHOP_ITEMS,
  SKU_FAMILY,
  VEHICLES,
  cableSku,
  cargoSku,
  cosmeticSku,
  detectorSku,
  fuelSku,
  magnetSku,
  shopItemBySku,
  skuFamily,
  skuIndex,
  skuOf,
  vehicleSku,
} from '../src/index.ts';

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

const pricesOfFamily = (family: number): number[] =>
  SHOP_ITEMS.filter((item) => item.family === family).map((item) => item.price);

describe('SKU encoding', () => {
  it('packs the family into the high byte and the index into the low byte', () => {
    expect(skuOf(SKU_FAMILY.magnet, 6)).toBe(262);
    expect(skuFamily(262)).toBe(SKU_FAMILY.magnet);
    expect(skuIndex(262)).toBe(6);
  });

  it('rejects an index outside 0 to 255', () => {
    expect(() => skuOf(SKU_FAMILY.cosmetic, 256)).toThrow(RangeError);
    expect(() => skuOf(SKU_FAMILY.cosmetic, -1)).toThrow(RangeError);
    expect(() => skuOf(SKU_FAMILY.cosmetic, 1.5)).toThrow(RangeError);
  });

  it('indexes magnet and cargo levels as (class - 1) * 4 + level', () => {
    expect(magnetSku(1, 2)).toBe(1 * 256 + 2);
    expect(magnetSku(4, 3)).toBe(1 * 256 + 15);
    expect(cargoSku(1, 2)).toBe(5 * 256 + 2);
    expect(cargoSku(2, 3)).toBe(5 * 256 + 7);
  });

  it('indexes vehicles and fuel by class, cable and detector by level', () => {
    expect(vehicleSku(2)).toBe(2 * 256 + 2);
    expect(cableSku(3)).toBe(3 * 256 + 3);
    expect(detectorSku(1)).toBe(6 * 256 + 1);
    expect(BOMB_KIT_SKU).toBe(7 * 256);
    expect(fuelSku(4)).toBe(8 * 256 + 4);
    expect(cosmeticSku(30)).toBe(9 * 256 + 30);
  });

  it('gives every shop item a unique SKU that fits 16 bits', () => {
    const skus = SHOP_ITEMS.map((item) => item.sku);
    expect(new Set(skus).size).toBe(skus.length);
    expect(Math.max(...skus)).toBeLessThan(65_536);
    expect(Math.min(...skus)).toBeGreaterThan(0);
  });

  it('lists 58 shop items', () => {
    expect(SHOP_ITEMS).toHaveLength(58);
  });

  it('never reuses the retired permit family 4 (ADR 0014)', () => {
    expect(RETIRED_SKU_FAMILIES).toEqual([4]);
    expect(Object.values(SKU_FAMILY)).not.toContain(4);
    expect(SHOP_ITEMS.some((item) => skuFamily(item.sku) === 4)).toBe(false);
    expect(SHOP_ITEMS.some((item) => /permit/i.test(item.label))).toBe(false);
  });

  it('rejects an unknown SKU', () => {
    expect(() => shopItemBySku(0)).toThrow(RangeError);
    expect(() => shopItemBySku(magnetSku(1, 2) - 1)).toThrow(RangeError);
  });
});

describe('prices', () => {
  it('follows the main progression of PRD 9.2 in order', () => {
    expect(MAIN_PROGRESSION.map((sku) => shopItemBySku(sku).price)).toEqual([
      80, 160, 1_000, 1_100, 550, 850, 1_000, 2_500, 2_200, 2_600, 7_600, 6_400, 9_000,
    ]);
  });

  it('names the main progression steps', () => {
    expect(MAIN_PROGRESSION.map((sku) => shopItemBySku(sku).label)).toEqual([
      'Rope magnet level 2',
      'Rope magnet level 3',
      'Cable level 2',
      'Pickup',
      'Winch magnet level 2',
      'Winch magnet level 3',
      'Cable level 3',
      'Heavy truck',
      'Large winch magnet level 2',
      'Large winch magnet level 3',
      'Crane truck',
      'Electromagnet level 2',
      'Electromagnet level 3',
    ]);
  });

  it('sums the main progression to 35,040 coins (cable level 2 opens the deep middle, ADR 0016)', () => {
    expect(sum(MAIN_PROGRESSION.map((sku) => shopItemBySku(sku).price))).toBe(35_040);
  });

  it('totals cargo upgrades at 22,000 coins', () => {
    expect(sum(pricesOfFamily(SKU_FAMILY.cargo))).toBe(22_000);
  });

  it('totals the detector levels at 7,900 coins', () => {
    expect(sum(pricesOfFamily(SKU_FAMILY.detector))).toBe(7_900);
  });

  it('prices the Bomb Disposal Kit at 2,500 coins', () => {
    expect(BOMB_KIT_PRICE).toBe(2_500);
    expect(shopItemBySku(BOMB_KIT_SKU).price).toBe(2_500);
  });

  it('totals the optional upgrades at 32,400 coins', () => {
    expect(
      sum(pricesOfFamily(SKU_FAMILY.cargo)) +
        sum(pricesOfFamily(SKU_FAMILY.detector)) +
        sum(pricesOfFamily(SKU_FAMILY.bombKit)),
    ).toBe(32_400);
  });

  it('totals the cosmetics at 107,400 coins', () => {
    expect(sum(pricesOfFamily(SKU_FAMILY.cosmetic))).toBe(107_400);
  });

  it('sells fuel at one coin per unit, so full tanks cost 200, 600, 1,600', () => {
    expect(FUEL_PRICE_PER_UNIT).toBe(1);
    expect(pricesOfFamily(SKU_FAMILY.fuel)).toEqual([1, 1, 1]);
    expect(
      VEHICLES.filter((vehicle) => vehicle.tankUnits > 0).map(
        (vehicle) => vehicle.tankUnits * FUEL_PRICE_PER_UNIT,
      ),
    ).toEqual([200, 600, 1_600]);
  });
});

describe('sellers', () => {
  it('sells nothing at the merchant, who only buys cargo', () => {
    expect(SHOP_ITEMS.some((item) => item.seller === 'merchant')).toBe(false);
  });

  it('sells fuel at the fuel station', () => {
    expect(shopItemBySku(fuelSku(2)).seller).toBe('fuelAttendant');
  });

  it('sells hats, vests, and boots at the market stall', () => {
    expect([1, 2, 3, 4, 5, 6].map((id) => shopItemBySku(cosmeticSku(id)).seller)).toEqual(
      Array.from({ length: 6 }, () => 'streetVendor'),
    );
  });

  it('sells everything else at the workshop', () => {
    const others = SHOP_ITEMS.filter(
      (item) =>
        item.family !== SKU_FAMILY.fuel &&
        !(item.family === SKU_FAMILY.cosmetic && item.index <= 6),
    );
    expect(new Set(others.map((item) => item.seller))).toEqual(new Set(['mechanic']));
  });
});
