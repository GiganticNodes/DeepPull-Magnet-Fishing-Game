import type { ShoreHold, ShoreSide } from './shore-spot.ts';
import type { SpotOffer } from './trip-here.ts';

/**
 * The fish prompt never disappears at a lake's shore without a word (bug 138): where the fish key
 * cannot fish, the prompt itself says why in a few words, and a press says it in a full line.
 * The reasons come from where the player stands (in the water, past the grid's reach) and from
 * the public facts of the player (no magnet allowed at the lake) or its own decrypted hold (full).
 * Every rule stays the chain's: these only explain what the chain would do. Pure.
 */

/** The words for a side, as the prompt says it ("Walk 35 m left"). */
const SIDE_WORD: Readonly<Record<ShoreSide, string>> = {
  ahead: 'ahead',
  left: 'left',
  right: 'right',
  behind: 'back',
};

/** The prompt where the player stands cannot cast: a few words, the key still shown. */
export function holdLabel(hold: ShoreHold): string {
  switch (hold.kind) {
    case 'wet':
      return 'Step onto the bank';
    case 'far':
      return `Walk ${hold.meters} m ${SIDE_WORD[hold.side]} to fish`;
  }
}

/** The line a press of the fish key says where the player stands cannot cast. */
export function holdLine(hold: ShoreHold): string {
  switch (hold.kind) {
    case 'wet':
      return 'Step out of the water: you cast from the bank.';
    case 'far':
      return hold.side === 'ahead' || hold.side === 'behind'
        ? `The grid is out of throwing range. Walk about ${hold.meters} m ${SIDE_WORD[hold.side]}.`
        : `The grid is out of throwing range. Walk about ${hold.meters} m to your ${hold.side}.`;
  }
}

/** What the player has for a lake, besides the trip: what the prompt adds a reason for. */
export interface FishGear {
  /** No owned magnet can be used at this lake (its tool classes, or the vehicle for it). */
  readonly noTool: boolean;
  /** The decrypted hold of the vehicle is full: every catch stays in the water. */
  readonly cargoFull: boolean;
}

/** The prompt of a lake with no usable magnet. */
export const NO_TOOL_LABEL = 'No magnet works here';
/** The prompt of a lake while the hold is full; the key still fishes. */
export const CARGO_FULL_LABEL = 'Fish (cargo full)';

/**
 * The prompt of a lake's shore with the player's gear: the offer's own words (`spotLabel`),
 * unless no magnet works there (a trip there would be wasted too) or the hold is full.
 */
export function gearLabel(offer: SpotOffer, offerLabel: string, gear: FishGear): string {
  if (gear.noTool && (offer.kind === 'fish' || offer.kind === 'trip')) return NO_TOOL_LABEL;
  if (gear.cargoFull && offer.kind === 'fish') return CARGO_FULL_LABEL;
  return offerLabel;
}

/** True when the gear alone keeps the fish key from fishing at that lake: the prompt dims. */
export function gearBlocks(offer: SpotOffer, gear: FishGear): boolean {
  return gear.noTool && (offer.kind === 'fish' || offer.kind === 'trip');
}

/** The line a press says at a lake where no owned magnet works. */
export function noToolLine(lakeName: string): string {
  return `None of your magnets works at ${lakeName}.`;
}

/** True when a hold of `grams` is full for `capacity` grams (0 when unknown: never full). */
export function isCargoFull(grams: number | undefined, capacity: number): boolean {
  return grams !== undefined && capacity > 0 && grams >= capacity;
}
