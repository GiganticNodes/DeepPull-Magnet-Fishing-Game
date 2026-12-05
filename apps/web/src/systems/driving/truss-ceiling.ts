import type { BridgeDeck } from '../../state/location-store.ts';
import { worldToFrame } from '../locations/location-data.ts';

/**
 * The roof a camera keeps under while the Bridge Creek bridge is in the scene: inside the truss,
 * below its portal bracing and overhead struts, so the chase camera never rides on top of the
 * truss looking down through the bracing at the vehicle. Pure, from the clearance the asset
 * pipeline measured on the bridge (`span.clearance` of the shipped location).
 */

/** A camera stays this far under the lowest structure over the roadway, in meters. */
export const TRUSS_CEILING_MARGIN = 0.35;

/**
 * Beyond the deck (along the road) and beyond the clear roadway (across it), the roof rises this
 * many meters per meter, so a camera following a vehicle into the truss glides down under the
 * portal and back up as it leaves, instead of jumping at the portal.
 */
export const TRUSS_CEILING_SLOPE = 0.6;

/**
 * The highest a camera may stand at (x, z), in world meters: under the truss the clear height
 * over the deck less `TRUSS_CEILING_MARGIN`, rising by `TRUSS_CEILING_SLOPE` with the distance
 * out of the truss along and across the road. Infinite without a mounted bridge.
 */
export function trussCeiling(deck: BridgeDeck | undefined, x: number, z: number): number {
  if (deck === undefined) return Number.POSITIVE_INFINITY;
  const { deckTop, width, height, from, to } = deck.clearance;
  const { across, toward } = worldToFrame(deck.frame, x, z);
  const along = Math.max(0, from - toward, toward - to);
  const aside = Math.max(0, Math.abs(across) - width / 2);
  return deckTop + height - TRUSS_CEILING_MARGIN + TRUSS_CEILING_SLOPE * (along + aside);
}
