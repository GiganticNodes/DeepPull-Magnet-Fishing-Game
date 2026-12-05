import {
  COSMETICS,
  SHOP_ITEMS,
  SKU_FAMILY,
  isToolClass,
  vehicleByClass,
  type ShopItem,
  type SkuFamily,
  type ToolClass,
} from '@deeppull/game-data';

/**
 * What the counters in Town can offer a player (PRD 8.8). The states mirror the public
 * prerequisites of `requestPurchase`, so the interface only offers what the contract accepts.
 * Whether the encrypted balance covers a price is decided on chain, never here.
 */

/** The public facts of a player that purchases depend on. */
export interface Shopper {
  /** Magnet level per class, 0 when the vehicle of that class is not owned. */
  readonly magnetLevel: readonly number[];
  /** Cargo level per vehicle. */
  readonly cargoLevel: readonly number[];
  /** Fuel units per vehicle. */
  readonly fuel: readonly number[];
  readonly cableLevel: number;
  /** Bit mask of lake permits: lake 1 is bit 0. */
  readonly lakePermits: number;
  readonly detectorLevel: number;
  readonly bombKit: boolean;
  /** Bit mask of owned cosmetics by cosmetic id. */
  readonly cosmeticsOwned: bigint;
}

/** `available` can be bought now, `owned` was bought before, `locked` needs something first. */
export type OfferState = 'available' | 'owned' | 'locked';

export interface Offer {
  readonly item: ShopItem;
  /** Units to buy: 1, or the fuel units that fill the tank. */
  readonly quantity: number;
  /** Coins the whole purchase costs. */
  readonly price: number;
  readonly state: OfferState;
}

/** Magnet and cargo indexes are `(class - 1) * 4 + level`. */
const LEVEL_SLOTS = 4;

function at(values: readonly number[], slot: number): number {
  return values[slot] ?? 0;
}

/** An upgrade ladder: a level is bought right after the one below it. */
function ladder(ownedLevel: number, level: number): OfferState {
  if (ownedLevel >= level) return 'owned';
  return ownedLevel + 1 === level ? 'available' : 'locked';
}

/** Free space in the tank of a vehicle, in fuel units. */
export function missingFuel(shopper: Pick<Shopper, 'fuel'>, vehicleClass: ToolClass): number {
  return Math.max(0, vehicleByClass(vehicleClass).tankUnits - at(shopper.fuel, vehicleClass - 1));
}

export function offerState(shopper: Shopper, item: ShopItem): OfferState {
  const { index } = item;
  switch (item.family) {
    case SKU_FAMILY.magnet:
      return ladder(at(shopper.magnetLevel, Math.floor(index / LEVEL_SLOTS)), index % LEVEL_SLOTS);
    case SKU_FAMILY.vehicle:
      // A vehicle is bought once, after the class below it.
      if (at(shopper.magnetLevel, index - 1) !== 0) return 'owned';
      return at(shopper.magnetLevel, index - 2) !== 0 ? 'available' : 'locked';
    case SKU_FAMILY.cable:
      return ladder(shopper.cableLevel, index);
    case SKU_FAMILY.permit:
      return (shopper.lakePermits & (1 << (index - 1))) === 0 ? 'available' : 'owned';
    case SKU_FAMILY.cargo: {
      const slot = Math.floor(index / LEVEL_SLOTS);
      if (at(shopper.magnetLevel, slot) === 0) return 'locked';
      return ladder(at(shopper.cargoLevel, slot), index % LEVEL_SLOTS);
    }
    case SKU_FAMILY.detector:
      return ladder(shopper.detectorLevel, index);
    case SKU_FAMILY.bombKit:
      return shopper.bombKit ? 'owned' : 'available';
    case SKU_FAMILY.fuel:
      if (!isToolClass(index) || at(shopper.magnetLevel, index - 1) === 0) return 'locked';
      // A full tank takes no more fuel.
      return missingFuel(shopper, index) === 0 ? 'owned' : 'available';
    case SKU_FAMILY.cosmetic: {
      if ((shopper.cosmeticsOwned >> BigInt(index)) % 2n === 1n) return 'owned';
      // A paint belongs to a vehicle the player owns.
      const vehicle = COSMETICS.find((cosmetic) => cosmetic.id === index)?.vehicleClass;
      return vehicle === undefined || at(shopper.magnetLevel, vehicle - 1) !== 0
        ? 'available'
        : 'locked';
    }
  }
}

export function offerFor(shopper: Shopper, item: ShopItem): Offer {
  const quantity =
    item.family === SKU_FAMILY.fuel && isToolClass(item.index)
      ? missingFuel(shopper, item.index)
      : 1;
  return { item, quantity, price: item.price * quantity, state: offerState(shopper, item) };
}

/**
 * The coins still missing for the cheapest offer that can be bought now, when the balance
 * covers none of them: the counter then says so once instead of only greying every row.
 * Undefined while the balance is unknown, when nothing is on offer, or when one is affordable.
 */
export function shortOfCheapest(
  offers: readonly Offer[],
  coins: bigint | undefined,
): bigint | undefined {
  if (coins === undefined) return undefined;
  let cheapest: bigint | undefined;
  for (const offer of offers) {
    if (offer.state !== 'available') continue;
    const price = BigInt(offer.price);
    if (price <= coins) return undefined;
    if (cheapest === undefined || price < cheapest) cheapest = price;
  }
  return cheapest === undefined ? undefined : cheapest - coins;
}

/** The offers of some purchase families, in the order of the shop catalog. */
export function offersOf(shopper: Shopper, families: readonly SkuFamily[]): Offer[] {
  return SHOP_ITEMS.filter((item) => families.includes(item.family)).map((item) =>
    offerFor(shopper, item),
  );
}

/** How full the tank of a vehicle is, from 0 to 1. A vehicle without a tank counts as full. */
export function tankShare(shopper: Pick<Shopper, 'fuel'>, vehicleClass: ToolClass): number {
  const tank = vehicleByClass(vehicleClass).tankUnits;
  return tank === 0 ? 1 : Math.min(1, at(shopper.fuel, vehicleClass - 1) / tank);
}
