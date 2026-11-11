import {
  COSMETIC_SLOT_BITS,
  COSMETIC_SLOTS,
  COSMETICS,
  vehicleByClass,
  type Cosmetic,
  type CosmeticSlot,
} from '@deeppull/game-data';

/**
 * Cosmetics as the contract keeps them (PRD 8.18). Ownership and equipment are public: the
 * owned mask has bit `id` set for every bought cosmetic, and the equipped word packs one
 * cosmetic id per slot. These functions mirror `TownLogic.equipCosmetic`, so the wardrobe only
 * offers a choice the contract accepts.
 */

const SLOT_VALUE_MASK = (1n << BigInt(COSMETIC_SLOT_BITS)) - 1n;

/** The cosmetic with this id, or undefined for 0 ("Nothing") and unknown ids. */
export function cosmeticById(id: number): Cosmetic | undefined {
  // Ids run from 1 in catalog order.
  const cosmetic = COSMETICS[id - 1];
  return cosmetic?.id === id ? cosmetic : undefined;
}

/** The cosmetic id in every equip slot, slot 0 first; 0 means the slot is empty. */
export function equippedOf(word: bigint): number[] {
  return COSMETIC_SLOTS.map(({ slot }) =>
    Number((word >> BigInt(slot * COSMETIC_SLOT_BITS)) & SLOT_VALUE_MASK),
  );
}

/** True when the owned mask holds the cosmetic. "Nothing" (id 0) is never owned. */
export function ownsCosmetic(ownedMask: bigint, id: number): boolean {
  if (cosmeticById(id) === undefined) return false;
  return ((ownedMask >> BigInt(id)) & 1n) === 1n;
}

/**
 * True when the cosmetic goes into the slot: same category, and a paint only on its own
 * vehicle. This is `Catalog.cosmeticSlotMask`, the check behind `CosmeticDoesNotFit`.
 */
function fits(cosmetic: Cosmetic, slot: CosmeticSlot): boolean {
  return (
    cosmetic.category === slot.category &&
    (cosmetic.vehicleClass === undefined || cosmetic.vehicleClass === slot.vehicleClass)
  );
}

/** The owned cosmetics that can be equipped in a slot, in catalog order. */
export function slotOptions(slot: number, ownedMask: bigint): Cosmetic[] {
  const target = COSMETIC_SLOTS[slot];
  if (target === undefined) return [];
  return COSMETICS.filter(
    (cosmetic) => ownsCosmetic(ownedMask, cosmetic.id) && fits(cosmetic, target),
  );
}

/** The public facts of a player the wardrobe depends on. */
export interface Dresser {
  /** Magnet level per class, 0 when the vehicle of that class is not owned. */
  readonly magnetLevel: readonly number[];
  readonly cosmeticsEquipped: bigint;
}

/**
 * The slots the wardrobe shows: the wearables, the magnet skin, and the paint and sticker of
 * every owned vehicle. A slot that shows something stays, so that it can be emptied.
 */
export function wardrobeSlots(player: Dresser): CosmeticSlot[] {
  const equipped = equippedOf(player.cosmeticsEquipped);
  return COSMETIC_SLOTS.filter(
    (slot) =>
      slot.vehicleClass === undefined ||
      (player.magnetLevel[slot.vehicleClass - 1] ?? 0) > 0 ||
      (equipped[slot.slot] ?? 0) !== 0,
  );
}

const CATEGORY_LABEL: Readonly<Record<CosmeticSlot['category'], string>> = {
  hat: 'Hat',
  vest: 'Vest',
  boots: 'Boots',
  paint: 'paint',
  sticker: 'sticker',
  magnetSkin: 'Magnet skin',
};

/** The name of a slot: `Hat`, or `Pickup paint` for a slot that belongs to a vehicle. */
export function slotLabel(slot: CosmeticSlot): string {
  const category = CATEGORY_LABEL[slot.category];
  return slot.vehicleClass === undefined
    ? category
    : `${vehicleByClass(slot.vehicleClass).name} ${category}`;
}
