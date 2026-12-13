import {
  COSMETICS,
  type CosmeticCategory,
  type CosmeticSlot,
  type Seller,
} from '@deeppull/game-data';

import {
  cosmeticThumbnail,
  magnetThumbnail,
  vehicleThumbnail,
  type Thumbnail,
} from '../../assets/icons.ts';
import { cosmeticById } from '../../knowledge/cosmetics.ts';

/**
 * How a wardrobe slot looks: what its row pictures and says. Every slot shows a rendered
 * picture of the game's own assets, never an icon of the set:
 *
 * - `worn`: a cosmetic fills the slot, shown by its own picture.
 * - `stock`: nothing fills it and the thing looks as it came: a vehicle in its factory paint,
 *   the starter rope magnet without a skin.
 * - `empty`: nothing fills it: the first cosmetic of its kind (the Bucket Hat, the Fishing Vest,
 *   the Rubber Boots, the first sticker design, the Anchor Ring) shown grey and faint in an empty
 *   socket with a plus (`SlotPicture`, the ghost thumb of `@deeppull/ui`).
 */
export type SlotLook = 'worn' | 'stock' | 'empty';

export interface SlotView {
  readonly look: SlotLook;
  readonly picture: Thumbnail | undefined;
  /** What the slot shows now, in words. */
  readonly value: string;
}

/** The words for a slot with nothing in it, also the label of the choice that empties it. */
const EMPTY_VALUE: Readonly<Record<CosmeticCategory, string>> = {
  hat: 'No hat',
  vest: 'No vest',
  boots: 'No boots',
  paint: 'Factory paint',
  sticker: 'No sticker',
  magnetSkin: 'No skin',
};

/** The words for an empty slot of a category. */
export function emptyValue(category: CosmeticCategory): string {
  return EMPTY_VALUE[category];
}

/** The starter magnet, the one every player has: a skin-less magnet slot shows it plain. */
const STARTER_MAGNET = { toolClass: 1, level: 1 } as const;

/** The picture of a slot with nothing in it. */
function emptyPicture(slot: CosmeticSlot): { look: SlotLook; picture: Thumbnail | undefined } {
  if (slot.category === 'paint' && slot.vehicleClass !== undefined) {
    return { look: 'stock', picture: vehicleThumbnail(slot.vehicleClass) };
  }
  if (slot.category === 'magnetSkin') {
    return {
      look: 'stock',
      picture: magnetThumbnail(STARTER_MAGNET.toolClass, STARTER_MAGNET.level),
    };
  }
  const first = COSMETICS.find((cosmetic) => cosmetic.category === slot.category);
  return { look: 'empty', picture: first === undefined ? undefined : cosmeticThumbnail(first) };
}

/** What a slot pictures and says with the cosmetic `equippedId` in it (0: nothing). */
export function slotView(slot: CosmeticSlot, equippedId: number): SlotView {
  const current = cosmeticById(equippedId);
  if (current !== undefined) {
    return { look: 'worn', picture: cosmeticThumbnail(current), value: current.name };
  }
  return { ...emptyPicture(slot), value: emptyValue(slot.category) };
}

/**
 * Where a slot's cosmetics are bought, for a slot the player owns nothing for. The wardrobe sits
 * under the market stall's shelf, so the stall's own wares are "above".
 */
const WHERE_SOLD: Readonly<Record<Seller, string>> = {
  streetVendor: 'Buy one above',
  mechanic: 'Buy at the workshop',
  merchant: 'Buy from the merchant',
  fuelAttendant: 'Buy at the fuel station',
};

export function whereSold(slot: CosmeticSlot): string | undefined {
  const seller = COSMETICS.find((cosmetic) => cosmetic.category === slot.category)?.seller;
  return seller === undefined ? undefined : WHERE_SOLD[seller];
}
