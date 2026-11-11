import { TOOL_CLASSES, type Seller, type ToolClass } from './types.ts';
import { vehicleByClass } from './vehicles.ts';

export type CosmeticCategory = 'hat' | 'vest' | 'boots' | 'paint' | 'sticker' | 'magnetSkin';

/** A visual only item (PRD 8.18). Ownership and equipment are public. */
export interface Cosmetic {
  /**
   * Stable id, 1 to 30. It is the bit position in the owned mask and the value
   * stored in an equip slot; 0 in a slot means nothing is equipped.
   */
  readonly id: number;
  readonly category: CosmeticCategory;
  readonly name: string;
  readonly price: number;
  readonly seller: Seller;
  /** Paint only: the vehicle this finish is bought for. */
  readonly vehicleClass?: ToolClass;
}

const WEARABLES = [
  ['hat', 'Bucket Hat', 500],
  ['hat', 'Hard Hat', 1_500],
  ['hat', 'Captain Hat', 5_000],
  ['vest', 'Fishing Vest', 800],
  ['vest', 'Hi-Vis Vest', 2_000],
  ['boots', 'Rubber Boots', 600],
] as const satisfies readonly (readonly [CosmeticCategory, string, number])[];

const PAINT_FINISHES = [
  ['Solid color', 1_000],
  ['Metallic', 3_000],
  ['Pattern', 8_000],
] as const;

const STICKER_DESIGNS = [
  'Anchor',
  'Lucky Horseshoe',
  'Flames',
  'Lightning Bolt',
  'Fish Bones',
  'Racing Stripes',
  'Crossed Wrenches',
  'Gold Star',
] as const;

const STICKER_PRICE = 500;

const MAGNET_SKINS = [
  ['Rusty Gold', 4_000],
  ['Neon', 6_000],
  ['Diamond Plate', 10_000],
  ['Golden Magnet', 25_000],
] as const;

function buildCosmetics(): readonly Cosmetic[] {
  const cosmetics: Cosmetic[] = [];
  const add = (cosmetic: Omit<Cosmetic, 'id'>): void => {
    cosmetics.push({ id: cosmetics.length + 1, ...cosmetic });
  };

  for (const [category, name, price] of WEARABLES) {
    add({ category, name, price, seller: 'streetVendor' });
  }
  for (const vehicleClass of TOOL_CLASSES) {
    for (const [finish, price] of PAINT_FINISHES) {
      add({
        category: 'paint',
        name: `${finish} paint (${vehicleByClass(vehicleClass).name})`,
        price,
        seller: 'mechanic',
        vehicleClass,
      });
    }
  }
  for (const design of STICKER_DESIGNS) {
    add({
      category: 'sticker',
      name: `${design} sticker`,
      price: STICKER_PRICE,
      seller: 'mechanic',
    });
  }
  for (const [name, price] of MAGNET_SKINS) {
    add({ category: 'magnetSkin', name, price, seller: 'mechanic' });
  }
  return cosmetics;
}

/**
 * Ids: hats 1 to 3, vests 4 to 5, boots 6, paints `7 + (vehicleClass - 1) * 3 + finish`,
 * stickers 19 to 26, magnet skins 27 to 30.
 */
export const COSMETICS: readonly Cosmetic[] = buildCosmetics();

/** A place where one cosmetic can be equipped. */
export interface CosmeticSlot {
  readonly slot: number;
  readonly category: CosmeticCategory;
  /** Paint and sticker slots belong to one vehicle. */
  readonly vehicleClass?: ToolClass;
}

/** Bits per equip slot in the packed equipped word. Twelve slots use 60 of 64 bits. */
export const COSMETIC_SLOT_BITS = 5;

function buildSlots(): readonly CosmeticSlot[] {
  const slots: CosmeticSlot[] = [];
  const add = (slot: Omit<CosmeticSlot, 'slot'>): void => {
    slots.push({ slot: slots.length, ...slot });
  };

  add({ category: 'hat' });
  add({ category: 'vest' });
  add({ category: 'boots' });
  for (const vehicleClass of TOOL_CLASSES) add({ category: 'paint', vehicleClass });
  for (const vehicleClass of TOOL_CLASSES) add({ category: 'sticker', vehicleClass });
  add({ category: 'magnetSkin' });
  return slots;
}

export const COSMETIC_SLOTS: readonly CosmeticSlot[] = buildSlots();

/**
 * Whether a cosmetic can be shown in a slot: the categories match, and a paint goes into the
 * paint slot of its own vehicle only. Stickers belong to no vehicle and fit every sticker slot.
 */
export function cosmeticFitsSlot(cosmetic: Cosmetic, slot: CosmeticSlot): boolean {
  return (
    cosmetic.category === slot.category &&
    (cosmetic.vehicleClass === undefined || cosmetic.vehicleClass === slot.vehicleClass)
  );
}

/** The equip slots a cosmetic fits as a bit mask: slot `s` is bit `s`. */
export function cosmeticSlotMask(cosmetic: Cosmetic): number {
  return COSMETIC_SLOTS.filter((slot) => cosmeticFitsSlot(cosmetic, slot)).reduce(
    (mask, slot) => mask | (1 << slot.slot),
    0,
  );
}
