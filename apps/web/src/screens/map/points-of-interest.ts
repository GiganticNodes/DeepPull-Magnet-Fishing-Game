import { LAKE_IDS, lakeById, type LakeId } from '@deeppull/game-data';

import { TOWN_CHARACTER_POSES } from '../../scenes/town/town-layout.ts';
import { TRAVEL_POSTS } from '../../systems/fast-travel/travel-posts.ts';
import { REGION_BOUNDS, forwardOf, lakeSite, type Place } from '../../systems/world-layout.ts';

/**
 * The places the maps mark with an icon (the HUD minimap and the full map): the counters of
 * Town, at each lake, the end of its road and the fishing spot, and the travel posts the player
 * marked (ADR 0011). Public world layout and this browser's marks only:
 * nothing here knows anything about a lakebed. Pure.
 */

export type PoiKind =
  'merchant' | 'workshop' | 'stall' | 'board' | 'museum' | 'fuel' | 'landing' | 'fishing' | 'post';

export interface PointOfInterest {
  /** Stable id: `merchant`, `landing-2`, `fishing-4`, `post-town`. */
  readonly id: string;
  readonly kind: PoiKind;
  /** The name a waypoint on it shows. */
  readonly label: string;
  /** Where the icon stands and where a waypoint on it leads: where the player can stand. */
  readonly x: number;
  readonly z: number;
  readonly lakeId?: LakeId;
}

/** The name of each kind in the legend of the full map. */
export const POI_KIND_LABELS: Readonly<Record<PoiKind, string>> = {
  merchant: 'Merchant',
  workshop: 'Workshop',
  stall: 'Market stall',
  board: 'Notice board',
  museum: 'Museum',
  fuel: 'Fuel',
  landing: 'Lake road end',
  fishing: 'Fishing spot',
  post: 'Travel post',
};

/** The counters of Town: where the person behind each one stands, which the player walks up to. */
const TOWN_COUNTERS: readonly {
  readonly kind: PoiKind;
  readonly character: keyof typeof TOWN_CHARACTER_POSES;
}[] = [
  { kind: 'merchant', character: 'merchant' },
  { kind: 'workshop', character: 'mechanic' },
  { kind: 'fuel', character: 'fuelAttendant' },
  { kind: 'museum', character: 'curator' },
  { kind: 'stall', character: 'streetVendor' },
  { kind: 'board', character: 'kid' },
];

/** Meters in front of a counter's person where the icon stands, so it never covers the roof. */
const COUNTER_STEP_METERS = 1.5;

function townPois(): PointOfInterest[] {
  return TOWN_COUNTERS.map(({ kind, character }) => {
    const pose = TOWN_CHARACTER_POSES[character];
    const forward = forwardOf(pose.heading);
    return {
      id: kind,
      kind,
      label: POI_KIND_LABELS[kind],
      x: pose.x + forward.x * COUNTER_STEP_METERS,
      z: pose.z + forward.z * COUNTER_STEP_METERS,
    };
  });
}

/**
 * The marks of each lake: the end of its road, named after the lake, and the spot the angler
 * casts from. `fishingSpots` holds the spots of the lakes whose shipped layout is loaded; the
 * others use the spot of the lake site.
 */
function lakePois(fishingSpots: ReadonlyMap<LakeId, Place>): PointOfInterest[] {
  return LAKE_IDS.flatMap((lakeId) => {
    const site = lakeSite(lakeId);
    const name = lakeById(lakeId).name;
    const spot = fishingSpots.get(lakeId) ?? site.fishingSpot;
    return [
      {
        id: `landing-${lakeId}`,
        kind: 'landing',
        label: name,
        x: site.landing.x,
        z: site.landing.z,
        lakeId,
      },
      {
        id: `fishing-${lakeId}`,
        kind: 'fishing',
        label: `${name} fishing spot`,
        x: spot.x,
        z: spot.z,
        lakeId,
      },
    ] satisfies PointOfInterest[];
  });
}

/** The travel posts the player marked, where each post stands (`travel-posts.ts`). */
function postPois(markedPosts: ReadonlySet<string>): PointOfInterest[] {
  return TRAVEL_POSTS.filter((post) => markedPosts.has(post.id)).map((post) => ({
    id: `post-${post.id}`,
    kind: 'post',
    label: post.name,
    x: post.pose.x,
    z: post.pose.z,
  }));
}

/**
 * Every marked place of the region.
 *
 * @param markedPosts The ids of the travel posts this player marked: only those show.
 */
export function pointsOfInterest(
  fishingSpots: ReadonlyMap<LakeId, Place> = new Map(),
  markedPosts: ReadonlySet<string> = new Set(),
): readonly PointOfInterest[] {
  return [...townPois(), ...lakePois(fishingSpots), ...postPois(markedPosts)];
}

/** The travel post a mark stands for, if it is one: `post-town` gives `town`. */
export function postIdOf(poi: PointOfInterest): string | undefined {
  return poi.kind === 'post' ? poi.id.slice('post-'.length) : undefined;
}

/** The lake whose water square holds a point, if any (the fishing grid fills the square). */
export function lakeWaterAt(x: number, z: number): LakeId | undefined {
  return LAKE_IDS.find((lakeId) => {
    const site = lakeSite(lakeId);
    const forward = forwardOf(site.heading);
    const dx = x - site.center.x;
    const dz = z - site.center.z;
    const across = Math.abs(dx * forward.z - dz * forward.x);
    const toward = Math.abs(dx * forward.x + dz * forward.z);
    const half = site.size / 2;
    return across <= half && toward <= half;
  });
}

/** Margin kept inside the region for a waypoint, in meters. */
const WAYPOINT_MARGIN_METERS = 20;

/**
 * Where a waypoint the player sets at `(x, z)` goes: inside the region, and out of the water. A
 * point on a lake goes to the lake's fishing spot, where the player can stand.
 *
 * @param waterAt The lake whose water holds a point: the shipped outlines when loaded.
 */
export function reachablePoint(
  x: number,
  z: number,
  fishingSpots: ReadonlyMap<LakeId, Place> = new Map(),
  waterAt: (x: number, z: number) => LakeId | undefined = lakeWaterAt,
): Place {
  const clampedX = Math.min(
    REGION_BOUNDS.maxX - WAYPOINT_MARGIN_METERS,
    Math.max(REGION_BOUNDS.minX + WAYPOINT_MARGIN_METERS, x),
  );
  const clampedZ = Math.min(
    REGION_BOUNDS.maxZ - WAYPOINT_MARGIN_METERS,
    Math.max(REGION_BOUNDS.minZ + WAYPOINT_MARGIN_METERS, z),
  );
  const lakeId = waterAt(clampedX, clampedZ);
  if (lakeId === undefined) return { x: clampedX, z: clampedZ };
  const spot = fishingSpots.get(lakeId) ?? lakeSite(lakeId).fishingSpot;
  return { x: spot.x, z: spot.z };
}

/**
 * The marked place nearest to a point within `radius` meters, if any: a click on the full map
 * that lands on an icon sets the waypoint on that place.
 */
export function poiNear(
  pois: readonly PointOfInterest[],
  x: number,
  z: number,
  radius: number,
): PointOfInterest | undefined {
  let best: PointOfInterest | undefined;
  let bestDistance = radius;
  for (const poi of pois) {
    const distance = Math.hypot(poi.x - x, poi.z - z);
    if (distance <= bestDistance) {
      best = poi;
      bestDistance = distance;
    }
  }
  return best;
}

/** The counters of Town show from this zoom on (pixels per meter), the fishing spots from the next. */
const TOWN_MARK_SCALE = 0.7;
const FISHING_MARK_SCALE = 1.5;
/** A lake's post stands 52 m up its road from the road's end: apart from its flag from here. */
const POST_MARK_SCALE = 0.4;
const TOWN_KINDS: ReadonlySet<PoiKind> = new Set<PoiKind>([
  'merchant',
  'workshop',
  'stall',
  'board',
  'museum',
  'fuel',
]);

/**
 * True when a mark of this kind reads at a zoom (pixels per meter). Zoomed out, the counters of
 * Town would cover each other and the fishing spot would cover the end of its road, so they wait
 * until there is room.
 */
export function markShows(kind: PoiKind, scale: number): boolean {
  if (TOWN_KINDS.has(kind)) return scale >= TOWN_MARK_SCALE;
  if (kind === 'fishing') return scale >= FISHING_MARK_SCALE;
  if (kind === 'post') return scale >= POST_MARK_SCALE;
  return true;
}
