import type { ModelSlotId } from '../../assets/manifest.ts';
import { STEP_METERS } from '../locations/location-data.ts';
import type { ShoreKind } from '../terrain/shores.ts';
import type { ScatterKind } from '../terrain/scatter.ts';
import {
  bandOutline,
  convexHull2,
  groundBounds,
  heightRange,
  prismPoints,
  slicedHullPoints,
  trunkCircle,
  type SolidGeometry,
  type SolidShape,
} from './solid-shapes.ts';
import type { TerraceRule } from './terraces.ts';

/**
 * Which models of the world are solid, and how each one's collider is measured from its
 * triangles (`solid-shapes.ts`). Presentation data of the client (CLAUDE.md section 8 keeps game
 * rules in `@deeppull/game-data`; colliders are not game rules): trees stop the player and the
 * vehicle at the trunk, rocks by their body, buildings by their walls, posts, signs, benches,
 * fences, and pumps by their box. Grass, flowers, reeds, lily pads, and bushes stay passable, as
 * does anything lower than a curb (`MIN_SOLID_HEIGHT`). Off chain only.
 */

/**
 * How a collider blocks the cameras: `bulk` things (buildings, rocks) pull the camera in front
 * of them; `thin` things (trunks, posts, signs, fences, characters) do not, or the view would
 * jump at every lamp post that passes behind the player.
 */
export type SolidSize = 'thin' | 'bulk';

export type SolidRule =
  /** A vertical cylinder at the trunk, measured in `band` and standing `height` meters. */
  | {
      readonly shape: 'trunk';
      readonly band: readonly [number, number];
      /** Share of the band's points inside the radius (`trunkCircle`). */
      readonly quantile: number;
      /**
       * Only points this close to the model's origin count: every tree and post asset stands
       * with its trunk base at the origin, and hanging foliage farther out is not the trunk.
       */
      readonly searchRadius: number;
      readonly minRadius: number;
      readonly maxRadius: number;
      readonly height: number;
      readonly size: SolidSize;
    }
  /** The box around the model's outline in `band`, from its base to its top. */
  | { readonly shape: 'box'; readonly band: readonly [number, number]; readonly size: SolidSize }
  /** The convex hull of the model's body, `slices` bands high (`slicedHullPoints`). */
  | { readonly shape: 'hull'; readonly slices: number; readonly size: SolidSize }
  /** The convex outline of the model's walls in `band`, standing from its base to its top. */
  | { readonly shape: 'walls'; readonly band: readonly [number, number]; readonly size: SolidSize };

/** Copies lower than this, after their scale, are stepped over and driven over. */
export const MIN_SOLID_HEIGHT = 0.35;

/**
 * Trunks are measured above the root flare and below the lowest branches, and stand well above
 * the player and the roof of any vehicle; the canopy never collides.
 */
const TREE: SolidRule = {
  shape: 'trunk',
  band: [0.7, 1.5],
  quantile: 0.5,
  searchRadius: 1,
  minRadius: 0.12,
  maxRadius: 0.6,
  height: 4.5,
  size: 'thin',
};

/** A palm's trunk leans, so it is measured lower, near its base. */
const PALM: SolidRule = { ...TREE, band: [0.3, 1.0], maxRadius: 0.4 };
/** A willow's branches hang down to the knee: its trunk is measured below them. */
const WILLOW: SolidRule = { ...TREE, band: [0.9, 1.6], quantile: 0.5, searchRadius: 0.7 };

/** A post (a street lamp): its column between the plinth and the arm. */
const POST: SolidRule = {
  shape: 'trunk',
  band: [0.6, 2.2],
  quantile: 0.9,
  searchRadius: 0.5,
  minRadius: 0.08,
  maxRadius: 0.3,
  height: 4,
  size: 'thin',
};

/**
 * A sign on a post (a junction's finger-post, a road sign): the post alone, measured below the
 * lowest arm, plate, or board, as a street lamp collides by its column and not its arm. Their
 * box from the ground up stopped a vehicle in the empty space under a signpost's arms, 1.2 m
 * beside the post (bug 96). The hulls reach no higher than 1.4 m, so the arms and plates (from
 * about 1.3 m up) never meet a hull; a person walks under them, as under a real one.
 */
const SIGN_POST: SolidRule = {
  shape: 'trunk',
  band: [0.4, 1.1],
  quantile: 0.9,
  searchRadius: 0.35,
  minRadius: 0.08,
  maxRadius: 0.2,
  height: 4,
  size: 'thin',
};

const ROCK: SolidRule = { shape: 'hull', slices: 6, size: 'bulk' };
/** Benches, fence panels, pumps, stalls: their box at walking height. */
const FURNITURE: SolidRule = { shape: 'box', band: [0.2, 2.0], size: 'thin' };
/** Buildings: their walls at walking height, above any step or slab that the player climbs. */
const BUILDING: SolidRule = { shape: 'walls', band: [0.4, 2.0], size: 'bulk' };
/** Parked cars on the roadside lots: the hull of their body, wheels and mirrors included. */
const PARKED_CAR: SolidRule = { shape: 'hull', slices: 4, size: 'bulk' };
/**
 * The landmarks of the lake dressing (`systems/placement/lake-dressing.ts`): the waterfall's
 * rocks and the rock crusher by the hull of their body; the rail siding by a lower hull, so its
 * track stays a low hump under the buffer stop.
 */
const LANDMARK_HULL: SolidRule = { shape: 'hull', slices: 4, size: 'bulk' };
const RAIL_SIDING: SolidRule = { shape: 'hull', slices: 3, size: 'bulk' };

/** The scattered props of the terrain (`systems/terrain/scatter.ts`); bushes stay passable. */
export const SCATTER_SOLIDS: Readonly<Record<ScatterKind, SolidRule | undefined>> = {
  broadleaf: TREE,
  conifer: TREE,
  palm: PALM,
  bush: undefined,
  rockSmall: ROCK,
  rockLarge: ROCK,
};

/** The model slots that stand in the world as solid things. */
export const SLOT_SOLIDS: Readonly<Partial<Record<ModelSlotId, SolidRule>>> = {
  'tree-broadleaf': TREE,
  'tree-conifer': TREE,
  'tree-palm': PALM,
  'rock-small': ROCK,
  'rock-large': ROCK,
  'lamp-post': POST,
  bench: FURNITURE,
  fence: FURNITURE,
  'sign-weight-limit': SIGN_POST,
  'sign-narrow-road': SIGN_POST,
  'sign-direction': SIGN_POST,
  'fuel-pump': FURNITURE,
  'scrap-shop': BUILDING,
  'workshop-garage': BUILDING,
  'fuel-station': BUILDING,
  museum: BUILDING,
  'market-stall': FURNITURE,
  'notice-board': FURNITURE,
  'house-1': BUILDING,
  'house-2': BUILDING,
  'house-3': BUILDING,
  'house-4': BUILDING,
  'ambient-car-1': PARKED_CAR,
  'ambient-car-2': PARKED_CAR,
  'ambient-car-3': PARKED_CAR,
  'camping-tent': FURNITURE,
  // The dressing of the world (`systems/placement/dressing.ts`, `lake-dressing.ts`).
  canoe: FURNITURE,
  waterfall: LANDMARK_HULL,
  lighthouse: BUILDING,
  'quarry-structures': LANDMARK_HULL,
  rails: RAIL_SIDING,
};

/**
 * Buildings walked on as well as into, measured as terraces (`terraces.ts`): their steps,
 * slabs, and kerbs are boxes the walk climbs with its autostep, their walls, posts, and pumps
 * boxes that stop it, and the room under a canopy or a portico stays open. The headroom is a
 * person's height, so the inside of a closed plinth or slab never counts as room.
 */
const BUILDING_TERRACES: TerraceRule = { cell: 0.1, climb: STEP_METERS, headroom: 1.7 };

/**
 * The fuel station's forecourt slab stands 0.28 m up: ramps along its open edges carry the
 * wheels onto it, so a vehicle drives under the canopy to the pumps. The walk, the cameras, and
 * the animals ignore the ramps (`COLLISION_GROUP.ramp`).
 */
const FORECOURT_TERRACES: TerraceRule = {
  ...BUILDING_TERRACES,
  ramp: { maxHeight: 0.32, length: 1.6 },
};

/** The buildings of Town that collide as terraces of their models, not as one outline. */
export const TERRACED_SLOTS: Readonly<Partial<Record<ModelSlotId, TerraceRule>>> = {
  'scrap-shop': BUILDING_TERRACES,
  'workshop-garage': BUILDING_TERRACES,
  'fuel-station': FORECOURT_TERRACES,
  museum: BUILDING_TERRACES,
  'house-1': BUILDING_TERRACES,
  'house-2': BUILDING_TERRACES,
  'house-3': BUILDING_TERRACES,
  'house-4': BUILDING_TERRACES,
};

/**
 * The placeholder shore props of the lakes (`systems/terrain/shores.ts`), while a lake's own
 * location is away: boulders and logs by their body, bollards by their box. Reeds stay passable.
 */
export const SHORE_SOLIDS: Readonly<Record<ShoreKind, SolidRule | undefined>> = {
  reed: undefined,
  boulder: ROCK,
  log: ROCK,
  bollard: FURNITURE,
};

/**
 * The assets of the Blender locations that are solid, by asset code (`layout.json`). Their
 * structures (decks, pads, the bridge, shore modules) already collide as triangle meshes
 * (`STRUCTURE_ASSETS`); reeds, lily pads, tufts, bushes, and the animals stay passable.
 */
export const LOCATION_ASSET_SOLIDS: ReadonlyMap<string, SolidRule> = new Map<string, SolidRule>([
  ['A-008', TREE], // broadleaf tree
  ['A-009', WILLOW], // willow tree by the water
  ['B-075', TREE], // pine tree
  ['B-076', TREE], // birch tree
  ['A-013', ROCK], // boulder, also the pebbles of the prompts (too low to collide)
  ['A-014', ROCK], // rock cluster
  ['A-020', SIGN_POST], // weight limit road sign
]);

/** The road furniture drawn from the placeholder meshes of `scenes/world/prop-geometries.ts`. */
export const ROAD_FURNITURE_SOLIDS = { lampPost: POST, fence: FURNITURE } as const;

/** The ground points (x, z pairs) at most `radius` from the origin. */
function withinRadius(points: readonly number[], radius: number): number[] {
  const kept: number[] = [];
  for (let at = 0; at + 1 < points.length; at += 2) {
    const x = points[at] ?? 0;
    const z = points[at + 1] ?? 0;
    if (x * x + z * z <= radius * radius) kept.push(x, z);
  }
  return kept;
}

/**
 * The shape a rule measures from a model's triangles, in the model's frame; undefined when the
 * model has nothing in the measured band.
 */
export function solidOf(rule: SolidRule, geometry: SolidGeometry): SolidShape | undefined {
  const { bottom, top } = heightRange(geometry);
  if (top <= bottom) return undefined;
  switch (rule.shape) {
    case 'trunk': {
      const band = bandOutline(geometry, rule.band[0], rule.band[1]);
      const circle = trunkCircle(withinRadius(band, rule.searchRadius), rule.quantile);
      if (circle === undefined) return undefined;
      const radius = Math.min(rule.maxRadius, Math.max(rule.minRadius, circle.radius));
      return {
        kind: 'cylinder',
        x: circle.x,
        z: circle.z,
        radius,
        bottom,
        top: Math.min(top, bottom + rule.height),
      };
    }
    case 'box': {
      const bounds = groundBounds(bandOutline(geometry, rule.band[0], rule.band[1]));
      return bounds === undefined ? undefined : { kind: 'box', ...bounds, bottom, top };
    }
    case 'hull': {
      const points = slicedHullPoints(geometry, rule.slices);
      return points.length < 12 ? undefined : { kind: 'hull', points, bottom, top };
    }
    case 'walls': {
      const outline = convexHull2(bandOutline(geometry, rule.band[0], rule.band[1]));
      if (outline.length < 3) return undefined;
      return { kind: 'hull', points: prismPoints(outline, bottom, top), bottom, top };
    }
  }
}
