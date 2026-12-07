import { LAKE_FRAME, type LakeId } from '@deeppull/game-data';

import {
  frameToWorld,
  insideOutline,
  worldToFrame,
  type FishingStance,
  type FramePoint,
  type LocationData,
  type LocationFrame,
} from '../locations/location-data.ts';
import type { WaterMode } from '../player/water-state.ts';
import { headingOf, type Place } from '../world-layout.ts';

/**
 * Where a player on foot can fish at a lake (bug 87): anywhere on its shore, not only at one
 * spot. PRD 5.2 measures the zones of the 12 by 12 grid as rings from the shoreline on all four
 * sides, and the contract checks a cell's zone against the cable (not the angler's distance),
 * so a throw from any bank names the same cells with the same rules. The angler casts from where
 * it stands, facing the middle of the grid; at the location's own fishing spot (a jetty, the
 * City River dock) it takes the location's stance as before. Pure presentation: the chain still
 * decides whether the player is at the lake (the trip) and whether a cast may go.
 */

/** How close to the water's edge, in meters, a player on dry ground stands at the shore. */
export const SHORE_BAND_METERS = 3.5;
/** How far from the fishing grid, in meters, a shore still counts: a throw reaches the grid. */
export const GRID_MARGIN_METERS = 12;
/** How close the player walks up to the location's own fishing spot, in meters. */
export const SPOT_REACH_METERS = 2.5;

/** A place at a lake where the player can fish now, and how the angler stands there. */
export interface ShoreSpot {
  readonly lakeId: LakeId;
  /** Where and how the angler stands to cast: where the player is, facing the grid. */
  readonly stance: FishingStance;
  /** True at the location's own fishing spot (its jetty or dock), where a click also starts. */
  readonly atSpot: boolean;
}

/** What `shoreSpotAt` reads of a mounted lake location. */
export interface ShoreSite {
  readonly data: Pick<LocationData, 'water'>;
  readonly frame: LocationFrame;
  /** The location's own stance (its fishing spot), undefined at a location without one. */
  readonly stance: FishingStance | undefined;
  /** Where the player walks up to that stance (the foot of a high deck, else the stance). */
  readonly approach: Place | undefined;
}

/** Distance from a frame point to the nearest edge of a closed outline, in meters. */
export function outlineDistance(outline: readonly FramePoint[], across: number, toward: number) {
  let best = Infinity;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i, i += 1) {
    const [a1, t1] = outline[j] ?? [0, 0];
    const [a2, t2] = outline[i] ?? [0, 0];
    const da = a2 - a1;
    const dt = t2 - t1;
    const length = da * da + dt * dt;
    const share =
      length === 0
        ? 0
        : Math.min(1, Math.max(0, ((across - a1) * da + (toward - t1) * dt) / length));
    best = Math.min(best, Math.hypot(across - (a1 + da * share), toward - (t1 + dt * share)));
  }
  return best;
}

/** Distance from a frame point to the fishing grid (the core square), 0 inside it. */
export function gridDistance(across: number, toward: number): number {
  const half = LAKE_FRAME.coreHalf;
  return Math.hypot(Math.max(0, Math.abs(across) - half), Math.max(0, Math.abs(toward) - half));
}

/**
 * The shore spot of a lake at a player's point, or undefined when the player cannot fish from
 * there. `dry` is true when the player stands on ground or a deck, not in water deeper than the
 * shallows. A dry point over the water (a jetty, a dock, a pier) counts at any distance from
 * the edge; a point on the bank counts within `SHORE_BAND_METERS` of the edge. Both need the
 * grid within `GRID_MARGIN_METERS`.
 */
export function shoreSpotAt(
  lakeId: LakeId,
  site: ShoreSite,
  player: { readonly x: number; readonly y: number; readonly z: number },
  dry: boolean,
): ShoreSpot | undefined {
  if (!dry) return undefined;
  const { approach, stance } = site;
  if (
    approach !== undefined &&
    stance !== undefined &&
    Math.hypot(player.x - approach.x, player.z - approach.z) <= SPOT_REACH_METERS
  ) {
    return { lakeId, stance, atSpot: true };
  }
  const { across, toward } = worldToFrame(site.frame, player.x, player.z);
  const toGrid = gridDistance(across, toward);
  if (toGrid <= 0 || toGrid > GRID_MARGIN_METERS) return undefined;
  const outline = site.data.water.outline;
  const overWater = insideOutline(outline, across, toward);
  if (!overWater && outlineDistance(outline, across, toward) > SHORE_BAND_METERS) return undefined;
  const middle = site.frame.origin;
  return {
    lakeId,
    stance: {
      x: player.x,
      y: player.y,
      z: player.z,
      heading: headingOf(middle.x - player.x, middle.z - player.z),
    },
    atSpot: false,
  };
}

/** Where something lies as seen by the player: in front, to a side, or behind. */
export type ShoreSide = 'ahead' | 'left' | 'right' | 'behind';

/**
 * Why a player at a lake's shore cannot cast from where it stands (bug 138), so the fish prompt
 * says so instead of hiding: in the water past the shallows (the angler casts from dry ground),
 * or on a bank too far along the water from the fishing grid for a throw (the long City River
 * quay), with how far to walk and which way.
 */
export type ShoreHold =
  | { readonly kind: 'wet' }
  | { readonly kind: 'far'; readonly meters: number; readonly side: ShoreSide };

/** What a lake's shore offers the player where it stands. */
export type ShoreReach =
  | { readonly kind: 'cast'; readonly spot: ShoreSpot }
  | { readonly kind: 'hold'; readonly lakeId: LakeId; readonly hold: ShoreHold };

/** The walk to the grid's reach is said in steps of this many meters, rounded up. */
export const FAR_STEP_METERS = 5;

/** The side of `bearing` for a player facing `heading` (radians, `headingOf`). */
export function sideOf(heading: number, bearing: number): ShoreSide {
  const gap = Math.atan2(Math.sin(bearing - heading), Math.cos(bearing - heading));
  const quarter = Math.PI / 4;
  if (Math.abs(gap) <= quarter) return 'ahead';
  if (Math.abs(gap) >= Math.PI - quarter) return 'behind';
  // A larger heading turns to the left (`forwardOf`: heading 0 faces +Z, PI/2 faces +X).
  return gap > 0 ? 'left' : 'right';
}

/**
 * What the shore of a lake offers a player on foot at its position (bug 138): a cast from there
 * (`shoreSpotAt`), a reason it cannot cast from there, or undefined away from the shore (inland,
 * swimming, over the open water of the grid). The bank counts within `SHORE_BAND_METERS` of the
 * water, and anything that stands over the water (a jetty, a dock, the shallows) counts too.
 *
 * @param player Where the player stands and where it faces.
 * @param water How deep the player stands in the water (`water-state.ts`).
 */
export function shoreReachAt(
  lakeId: LakeId,
  site: ShoreSite,
  player: { readonly x: number; readonly y: number; readonly z: number; readonly heading: number },
  water: WaterMode,
): ShoreReach | undefined {
  if (water === 'swim') return undefined;
  const dry = water === 'dry' || water === 'shallow';
  const spot = shoreSpotAt(lakeId, site, player, dry);
  if (spot !== undefined) return { kind: 'cast', spot };
  const { across, toward } = worldToFrame(site.frame, player.x, player.z);
  const toGrid = gridDistance(across, toward);
  if (toGrid <= 0) return undefined;
  const outline = site.data.water.outline;
  const atWater =
    insideOutline(outline, across, toward) ||
    outlineDistance(outline, across, toward) <= SHORE_BAND_METERS;
  if (!atWater) return undefined;
  if (!dry) return { kind: 'hold', lakeId, hold: { kind: 'wet' } };
  // On the bank, past the grid's reach: walk toward the nearest point of the grid's reach.
  const half = LAKE_FRAME.coreHalf;
  const nearest = frameToWorld(
    site.frame,
    Math.max(-half, Math.min(half, across)),
    Math.max(-half, Math.min(half, toward)),
  );
  const meters =
    Math.ceil((toGrid - GRID_MARGIN_METERS) / FAR_STEP_METERS) * FAR_STEP_METERS || FAR_STEP_METERS;
  const bearing = headingOf(nearest.x - player.x, nearest.z - player.z);
  return {
    kind: 'hold',
    lakeId,
    hold: { kind: 'far', meters, side: sideOf(player.heading, bearing) },
  };
}
