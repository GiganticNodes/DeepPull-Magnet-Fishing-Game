import {
  BRIDGE_CREEK,
  lakeLocationSlug,
  type LakeId,
  type LocationSlug,
} from '@deeppull/game-data';

import { worldDressing } from '../placement/dressing.ts';
import { roadsideLots } from '../placement/roadside-lots.ts';
import { SETTLEMENTS } from '../placement/settlements.ts';
import {
  bridgeOf,
  forwardOf,
  headingOf,
  lakeSite,
  pointAlong,
  type Place,
  type Pose,
  WIDE_ROAD_METERS,
} from '../world-layout.ts';

/**
 * The named spots of the development debug API (`window.__deepPullDebug.jump`): places a browser
 * check stands the player at instead of walking or driving there. Every spot is derived from the
 * public layout of the world (roads, settlements, lots, dressing, the lake sites), so it follows
 * the layout when the layout changes. Pure: the lake spots take the mounted location's stance
 * from the caller. Development only; nothing here knows anything about the lakebed.
 */

export const SPOT_IDS = [
  'town-spawn',
  'town-square',
  'market',
  'north-hamlet',
  'river-outskirts',
  'bridge-creek',
  'village-pond-jetty',
  'forest-lake',
  'city-river-quay',
  'quarry-lake',
  'lot-driveway',
] as const;

export type SpotId = (typeof SPOT_IDS)[number];

/** The name of each spot, as a person would type it. */
export const SPOT_NAMES: Readonly<Record<SpotId, string>> = {
  'town-spawn': 'Town spawn',
  'town-square': 'Town square',
  market: 'Market',
  'north-hamlet': 'North hamlet',
  'river-outskirts': 'River outskirts',
  'bridge-creek': 'Bridge Creek bridge',
  'village-pond-jetty': 'Village Pond jetty',
  'forest-lake': 'Forest Lake',
  'city-river-quay': 'City River quay',
  'quarry-lake': 'Quarry Lake',
  'lot-driveway': 'Roadside lot driveway',
};

/** Shorter names that lead to the same spots. */
const ALIASES: Readonly<Record<string, SpotId>> = {
  spawn: 'town-spawn',
  town: 'town-spawn',
  square: 'town-square',
  'town-market': 'market',
  'market-stall': 'market',
  hamlet: 'north-hamlet',
  outskirts: 'river-outskirts',
  bridge: 'bridge-creek',
  'bridge-creek-bridge': 'bridge-creek',
  pond: 'village-pond-jetty',
  'village-pond': 'village-pond-jetty',
  jetty: 'village-pond-jetty',
  'city-river': 'city-river-quay',
  quay: 'city-river-quay',
  quarry: 'quarry-lake',
  lot: 'lot-driveway',
  driveway: 'lot-driveway',
  'roadside-lot-driveway': 'lot-driveway',
};

/** The lake whose fishing stance each lake spot stands at. */
const STANCE_LAKES: Partial<Readonly<Record<SpotId, LakeId>>> = {
  'village-pond-jetty': 1,
  'forest-lake': 2,
  'city-river-quay': 3,
  'quarry-lake': 4,
};

/** How far before the Bridge Creek span the player stands, looking along the road at it. */
const BRIDGE_VIEW_METERS = 20;
/** How far from the market stall the player stands, toward the Town junction. */
const MARKET_VIEW_METERS = 14;
/**
 * How far to the right of a settlement road's center line the player stands: on the 0.5 m
 * shoulder past the edge of a wide road, out of the traffic's lane and short of the lamps.
 */
const ROADSIDE_OFFSET_METERS = WIDE_ROAD_METERS / 2 + 0.4;
/** The settlement whose first driveway is the lot driveway spot: the nearest to Town. */
const LOT_SETTLEMENT = 'north-hamlet';
/** Where the Town square spot stands, from the junction, looking at the middle of the square. */
const SQUARE_STAND: Place = { x: -7.5, z: -6.5 };

/** Spot names compare in lower case with every run of other characters as one dash. */
export function spotKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** The spot a name or alias stands for, or undefined. */
export function spotIdOf(name: string): SpotId | undefined {
  const key = spotKey(name);
  const direct = SPOT_IDS.find((id) => id === key);
  return direct ?? ALIASES[key];
}

/** A pose at `stand` that looks at `target`. */
export function lookAt(stand: Place, target: Place): Pose {
  return { x: stand.x, z: stand.z, heading: headingOf(target.x - stand.x, target.z - stand.z) };
}

/** What the caller knows about a mounted fishing location: its stance and approach. */
export interface StanceInfo {
  /** Where the angler stands to cast, its height, and the way it faces. */
  readonly stance:
    | { readonly x: number; readonly y: number; readonly z: number; readonly heading: number }
    | undefined;
  /** Where the player walks up to the stance: the stance itself unless it is a high deck. */
  readonly approach: Place | undefined;
}

/** Where a jump goes: a pose, its height when known, and the location that should be in the scene. */
export interface SpotTarget {
  readonly id: SpotId | 'custom';
  readonly pose: Pose;
  /** The surface height to stand on; undefined lets the walk find the highest ground there. */
  readonly y: number | undefined;
  /** The location that must be mounted for the spot to be right (its ground, deck, or bridge). */
  readonly location: LocationSlug | undefined;
  /** True when the pose came from the layout only, because the location was not mounted yet. */
  readonly provisional: boolean;
}

/** A pose given by hand: `{ x, z, heading }` (heading in radians, 0 faces +Z). */
export interface CustomSpot {
  readonly x: number;
  readonly z: number;
  readonly heading?: number;
  readonly y?: number;
}

export function isCustomSpot(value: unknown): value is CustomSpot {
  if (typeof value !== 'object' || value === null) return false;
  const { x, z, heading, y } = value as Record<string, unknown>;
  const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  return (
    finite(x) &&
    finite(z) &&
    (heading === undefined || finite(heading)) &&
    (y === undefined || finite(y))
  );
}

/** The middle of a settlement's stretch of road, on the road, looking along it. */
function settlementPose(id: string): Pose {
  const settlement = SETTLEMENTS.find((candidate) => candidate.id === id);
  if (settlement === undefined) throw new RangeError(`No settlement ${id}.`);
  const middle = pointAlong(settlement.lakeId, (settlement.from + settlement.to) / 2);
  const forward = forwardOf(middle.heading);
  // To the right of the way toward the lake: facing +Z (heading 0), the right hand is -X.
  return {
    x: middle.x - forward.z * ROADSIDE_OFFSET_METERS,
    z: middle.z + forward.x * ROADSIDE_OFFSET_METERS,
    heading: middle.heading,
  };
}

function marketPose(): Pose {
  const stalls = worldDressing().filter(
    (piece) => piece.zone === 'town' && piece.model === 'market-stall',
  );
  const nearest = stalls.slice().sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0];
  if (nearest === undefined) throw new RangeError('Town has no market stall.');
  const distance = Math.hypot(nearest.x, nearest.z) || 1;
  const stand = {
    x: nearest.x - (nearest.x / distance) * MARKET_VIEW_METERS,
    z: nearest.z - (nearest.z / distance) * MARKET_VIEW_METERS,
  };
  return lookAt(stand, nearest);
}

function lotDrivewayPose(): Pose {
  for (const lot of roadsideLots()) {
    if (lot.settlement !== LOT_SETTLEMENT) continue;
    const driveway = lot.paving.find((paving) => paving.kind === 'driveway');
    if (driveway !== undefined) return lookAt(driveway, lot.building);
  }
  throw new RangeError(`No lot of ${LOT_SETTLEMENT} has a driveway.`);
}

function bridgePose(): Pose {
  const span = bridgeOf(1);
  if (span === undefined) throw new RangeError('The Village Pond road has no bridge.');
  const stand = pointAlong(1, span.start - BRIDGE_VIEW_METERS);
  return lookAt(stand, pointAlong(1, (span.start + span.end) / 2));
}

/** The layout's own fishing spot of a lake, used until the location's stance is known. */
function lakeLayoutPose(lakeId: LakeId): Pose {
  const site = lakeSite(lakeId);
  return lookAt(site.fishingSpot, site.center);
}

function layoutPose(id: SpotId): Pose {
  switch (id) {
    case 'town-spawn':
      // `TOWN_SPAWN` of `scenes/town/town-layout.ts`, repeated here so this module stays out of
      // the scene folder: the player's own spawn (no request, the area's spawn).
      return { x: 6.5, z: 7.5, heading: Math.PI * 0.75 };
    case 'town-square':
      return lookAt(SQUARE_STAND, { x: 0, z: 0 });
    case 'market':
      return marketPose();
    case 'north-hamlet':
    case 'river-outskirts':
      return settlementPose(id);
    case 'bridge-creek':
      return bridgePose();
    case 'lot-driveway':
      return lotDrivewayPose();
    case 'village-pond-jetty':
    case 'forest-lake':
    case 'city-river-quay':
    case 'quarry-lake':
      return lakeLayoutPose(STANCE_LAKES[id] ?? 1);
  }
}

/** The location a spot needs in the scene, if any. */
export function spotLocation(id: SpotId): LocationSlug | undefined {
  if (id === 'bridge-creek') return BRIDGE_CREEK;
  const lakeId = STANCE_LAKES[id];
  return lakeId === undefined ? undefined : lakeLocationSlug(lakeId);
}

/**
 * Where a spot is. A lake spot stands at the location's approach, facing the way the angler
 * casts, once `stanceOf` knows the mounted location; before that it is the layout's fishing
 * spot of the lake, marked provisional.
 *
 * @throws RangeError for an unknown name or a malformed custom pose.
 */
export function resolveSpot(
  spot: string | CustomSpot,
  stanceOf: (slug: LocationSlug) => StanceInfo | undefined = () => undefined,
): SpotTarget {
  if (typeof spot !== 'string') {
    if (!isCustomSpot(spot)) throw new RangeError('A custom spot is { x, z, heading? }.');
    return {
      id: 'custom',
      pose: { x: spot.x, z: spot.z, heading: spot.heading ?? 0 },
      y: spot.y,
      location: undefined,
      provisional: false,
    };
  }
  const id = spotIdOf(spot);
  if (id === undefined) {
    throw new RangeError(`No spot named "${spot}". Spots: ${SPOT_IDS.join(', ')}.`);
  }
  const location = spotLocation(id);
  if (STANCE_LAKES[id] !== undefined && location !== undefined) {
    const info = stanceOf(location);
    const stance = info?.stance;
    if (stance !== undefined) {
      const approach = info?.approach;
      const standsOnStance =
        approach === undefined || Math.hypot(approach.x - stance.x, approach.z - stance.z) < 0.05;
      return {
        id,
        pose: standsOnStance
          ? { x: stance.x, z: stance.z, heading: stance.heading }
          : { x: approach.x, z: approach.z, heading: stance.heading },
        // On the stance, its own height (a deck); at an approach, the ground there.
        y: standsOnStance ? stance.y : undefined,
        location,
        provisional: false,
      };
    }
    return { id, pose: layoutPose(id), y: undefined, location, provisional: true };
  }
  return { id, pose: layoutPose(id), y: undefined, location, provisional: false };
}

/** Every spot with its name, for `help()` and the runner's README. */
export function spotList(): readonly { readonly id: SpotId; readonly name: string }[] {
  return SPOT_IDS.map((id) => ({ id, name: SPOT_NAMES[id] }));
}
