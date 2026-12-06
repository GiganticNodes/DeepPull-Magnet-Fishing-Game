import { nearestDryPoint } from '../locations/location-data.ts';
import type { Place } from '../world-layout.ts';

/**
 * Where a player on foot goes when a location's ground is missing under it (bug 109): the
 * nearest dry footing around where it stands, else the last firm ground it walked on, and only
 * then the location's fishing approach, which is where a trip to the lake stands the player up
 * and so read as a teleport back to the start. Pure; presentation only.
 */

/** A point the player last stood on, dry and grounded. */
export interface FirmGround {
  x: number;
  y: number;
  z: number;
  known: boolean;
}

export function createFirmGround(): FirmGround {
  return { x: 0, y: 0, z: 0, known: false };
}

/** Notes where the player stands now when that is dry, grounded footing. */
export function noteFirmGround(
  firm: FirmGround,
  feet: { readonly x: number; readonly y: number; readonly z: number },
  grounded: boolean,
  dry: boolean,
): void {
  if (!grounded || !dry) return;
  firm.x = feet.x;
  firm.y = feet.y;
  firm.z = feet.z;
  firm.known = true;
}

/** Where the rescue puts the player, and the height to stand at when the target is known. */
export interface WalkRescue {
  readonly x: number;
  readonly z: number;
  /** The height of the last firm ground when the rescue goes there, else undefined. */
  readonly y: number | undefined;
}

/**
 * The nearest dry point around `from` (`nearestDryPoint`, ties broken toward the last firm
 * ground), else the last firm ground, else the approach, else where the player stands.
 */
export function walkRescue(
  from: Place,
  dry: (x: number, z: number) => boolean,
  firm: FirmGround,
  approach: Place | undefined,
): WalkRescue {
  const last: Place | undefined = firm.known ? { x: firm.x, z: firm.z } : undefined;
  const fallback = last ?? approach ?? from;
  const out = nearestDryPoint(from, dry, fallback);
  if (out === last) return { x: last.x, z: last.z, y: firm.y };
  return { x: out.x, z: out.z, y: undefined };
}
