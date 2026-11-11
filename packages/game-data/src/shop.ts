import { COSMETICS } from './cosmetics.ts';
import { DETECTOR_LEVELS } from './detector.ts';
import { CABLE_LEVEL_PRICES, MAGNET_LEVEL_PRICES } from './tools.ts';
import {
  TOOL_CLASSES,
  forClass,
  forLevel,
  type Level,
  type Seller,
  type ToolClass,
} from './types.ts';
import { CARGO_LEVEL_PRICES, vehicleByClass } from './vehicles.ts';
import { lakeById } from './world.ts';

/**
 * Purchase families. A SKU is `family * 256 + index` and fits `uint16`, the
 * type `requestPurchase(sku, quantity)` takes (PRD 8.8).
 */
export const SKU_FAMILY = {
  magnet: 1,
  vehicle: 2,
  cable: 3,
  permit: 4,
  cargo: 5,
  detector: 6,
  bombKit: 7,
  fuel: 8,
  cosmetic: 9,
} as const;

export type SkuFamily = (typeof SKU_FAMILY)[keyof typeof SKU_FAMILY];

/** Levels that are bought. Level 1 comes with the starting kit or the vehicle. */
export type PurchasableLevel = 2 | 3;

/** Vehicle classes that are bought. The starter car is given at registration. */
export type PurchasableClass = 2 | 3 | 4;

/** Lakes that need a bought permit. The Village Pond permit is given at registration. */
export type PermitLake = 2 | 3 | 4;

const PURCHASABLE_LEVELS = [2, 3] as const satisfies readonly PurchasableLevel[];
const PURCHASABLE_CLASSES = [2, 3, 4] as const satisfies readonly PurchasableClass[];
const PERMIT_LAKES = [2, 3, 4] as const satisfies readonly PermitLake[];

const SKU_INDEX_LIMIT = 256;

export function skuOf(family: SkuFamily, index: number): number {
  if (!Number.isInteger(index) || index < 0 || index >= SKU_INDEX_LIMIT) {
    throw new RangeError(`SKU index ${index} is outside 0 to ${SKU_INDEX_LIMIT - 1}.`);
  }
  return family * SKU_INDEX_LIMIT + index;
}

export function skuFamily(sku: number): number {
  return Math.floor(sku / SKU_INDEX_LIMIT);
}

export function skuIndex(sku: number): number {
  return sku % SKU_INDEX_LIMIT;
}

/** Index of a (class, level) pair inside the magnet and cargo families. */
function classLevelIndex(toolClass: ToolClass, level: Level): number {
  return (toolClass - 1) * 4 + level;
}

export function magnetSku(toolClass: ToolClass, level: PurchasableLevel): number {
  return skuOf(SKU_FAMILY.magnet, classLevelIndex(toolClass, level));
}

export function vehicleSku(vehicleClass: PurchasableClass): number {
  return skuOf(SKU_FAMILY.vehicle, vehicleClass);
}

export function cableSku(level: PurchasableLevel): number {
  return skuOf(SKU_FAMILY.cable, level);
}

export function permitSku(lakeId: PermitLake): number {
  return skuOf(SKU_FAMILY.permit, lakeId);
}

export function cargoSku(vehicleClass: ToolClass, level: PurchasableLevel): number {
  return skuOf(SKU_FAMILY.cargo, classLevelIndex(vehicleClass, level));
}

export function detectorSku(level: Level): number {
  return skuOf(SKU_FAMILY.detector, level);
}

export const BOMB_KIT_SKU = skuOf(SKU_FAMILY.bombKit, 0);

/** Fuel is bought with `quantity` in fuel units, limited to the free space in the tank. */
export function fuelSku(vehicleClass: PurchasableClass): number {
  return skuOf(SKU_FAMILY.fuel, vehicleClass);
}

export function cosmeticSku(cosmeticId: number): number {
  return skuOf(SKU_FAMILY.cosmetic, cosmeticId);
}

/** Price of the Bomb Disposal Kit, bought once (PRD 8.11). */
export const BOMB_KIT_PRICE = 2_500;

/** Coins per fuel unit (PRD 8.3). */
export const FUEL_PRICE_PER_UNIT = 1;

export interface ShopItem {
  readonly sku: number;
  readonly family: SkuFamily;
  readonly index: number;
  readonly label: string;
  /** Coins per unit. Fuel is priced per fuel unit; everything else is bought once. */
  readonly price: number;
  readonly seller: Seller;
}

function shopItem(
  family: SkuFamily,
  sku: number,
  label: string,
  price: number,
  seller: Seller,
): ShopItem {
  return { sku, family, index: skuIndex(sku), label, price, seller };
}

/** Everything that can be bought, in family and then index order. */
export const SHOP_ITEMS: readonly ShopItem[] = [
  ...TOOL_CLASSES.flatMap((toolClass) =>
    PURCHASABLE_LEVELS.map((level) =>
      shopItem(
        SKU_FAMILY.magnet,
        magnetSku(toolClass, level),
        `${vehicleByClass(toolClass).toolName} level ${level}`,
        forLevel(forClass(MAGNET_LEVEL_PRICES, toolClass), level),
        'mechanic',
      ),
    ),
  ),
  ...PURCHASABLE_CLASSES.map((vehicleClass) =>
    shopItem(
      SKU_FAMILY.vehicle,
      vehicleSku(vehicleClass),
      vehicleByClass(vehicleClass).name,
      vehicleByClass(vehicleClass).price,
      'mechanic',
    ),
  ),
  ...PURCHASABLE_LEVELS.map((level) =>
    shopItem(
      SKU_FAMILY.cable,
      cableSku(level),
      `Cable level ${level}`,
      forLevel(CABLE_LEVEL_PRICES, level),
      'mechanic',
    ),
  ),
  ...PERMIT_LAKES.map((lakeId) =>
    shopItem(
      SKU_FAMILY.permit,
      permitSku(lakeId),
      `${lakeById(lakeId).name} permit`,
      lakeById(lakeId).permitPrice,
      'merchant',
    ),
  ),
  ...TOOL_CLASSES.flatMap((vehicleClass) =>
    PURCHASABLE_LEVELS.map((level) =>
      shopItem(
        SKU_FAMILY.cargo,
        cargoSku(vehicleClass, level),
        `${vehicleByClass(vehicleClass).name} cargo level ${level}`,
        forLevel(forClass(CARGO_LEVEL_PRICES, vehicleClass), level),
        'mechanic',
      ),
    ),
  ),
  ...DETECTOR_LEVELS.map((detector) =>
    shopItem(
      SKU_FAMILY.detector,
      detectorSku(detector.level),
      detector.name,
      detector.price,
      'mechanic',
    ),
  ),
  shopItem(SKU_FAMILY.bombKit, BOMB_KIT_SKU, 'Bomb Disposal Kit', BOMB_KIT_PRICE, 'mechanic'),
  ...PURCHASABLE_CLASSES.map((vehicleClass) =>
    shopItem(
      SKU_FAMILY.fuel,
      fuelSku(vehicleClass),
      `${vehicleByClass(vehicleClass).name} fuel`,
      FUEL_PRICE_PER_UNIT,
      'fuelAttendant',
    ),
  ),
  ...COSMETICS.map((cosmetic) =>
    shopItem(
      SKU_FAMILY.cosmetic,
      cosmeticSku(cosmetic.id),
      cosmetic.name,
      cosmetic.price,
      cosmetic.seller,
    ),
  ),
];

const SHOP_ITEM_BY_SKU = new Map(SHOP_ITEMS.map((item) => [item.sku, item]));

export function shopItemBySku(sku: number): ShopItem {
  const item = SHOP_ITEM_BY_SKU.get(sku);
  if (item === undefined) {
    throw new RangeError(`SKU ${sku} is not sold.`);
  }
  return item;
}

/** The 16 purchases of the main progression in their intended order (PRD 9.2). */
export const MAIN_PROGRESSION: readonly number[] = [
  magnetSku(1, 2),
  magnetSku(1, 3),
  cableSku(2),
  vehicleSku(2),
  permitSku(2),
  magnetSku(2, 2),
  permitSku(3),
  magnetSku(2, 3),
  cableSku(3),
  vehicleSku(3),
  magnetSku(3, 2),
  magnetSku(3, 3),
  permitSku(4),
  vehicleSku(4),
  magnetSku(4, 2),
  magnetSku(4, 3),
];
