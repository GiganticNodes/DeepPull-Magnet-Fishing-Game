import {
  SQUARE_RADIUS_METERS,
  TOWN_PARKING,
  localToWorld,
  townBuilding,
  type TownBuildingId,
} from '../../scenes/town/town-layout.ts';
import { TRAFFIC_SHOULDER_METERS } from '../traffic/corridors.ts';
import {
  forwardOf,
  headingOf,
  placeOf,
  pointAlong,
  roadOf,
  type Place,
  type Pose,
} from '../world-layout.ts';
import { entranceOf } from './entrances.ts';
import type { GroundSpot } from './footing.ts';
import { roadJunctions, type Junction } from './junctions.ts';
import type { LotPaving, RoadsideLot } from './roadside-lots.ts';

/**
 * The ways in (presentation only, off chain): the ground that must stay open so the player and
 * the cars can get where the world invites them. A lot's driveway and its parked car's way out
 * to the road, the footpath from the road to a front door, a forecourt or farmyard paved up to
 * the road, Town's paths from the square to the counters, the way out of Town's parking spot,
 * and the mouth of every junction. Every placer keeps its blocking pieces out of these zones:
 * the lots (`roadside-lots.ts`), the road fences, which open at each one with a post either side
 * (`road-fences.ts`), the dressing (`dressing.ts`), and the junction signposts (`signposts.ts`).
 * `access-audit.test.ts` walks every blocking piece of the world against every zone. Pure.
 */

export type AccessKind =
  'driveway' | 'path' | 'forecourt' | 'farmyard' | 'townPath' | 'parking' | 'junction';

export interface AccessZone {
  readonly kind: AccessKind;
  readonly id: string;
  /** The open ground, a convex outline. */
  readonly outline: readonly GroundSpot[];
  /**
   * What the zone leads to or holds, which may touch it: the house a path or driveway reaches,
   * the car parked on a driveway. Compared by identity with the pieces' outlines.
   */
  readonly serves: readonly (readonly GroundSpot[])[];
}

/** Blocking pieces keep at least this much room from a way in, in meters. */
export const ACCESS_GAP_METERS = 0.25;
/** A junction's mouth stays open this far along each road from its middle, in meters. */
export const JUNCTION_MOUTH_METERS = 8;
/** Width of Town's paths from the square to the counters (`town-models.ts`). */
const TOWN_PATH_WIDTH_METERS = 2.6;
/** The counters Town's paths lead to. */
const TOWN_PATHS: readonly TownBuildingId[] = ['scrap-shop', 'workshop-garage', 'museum'];
/** A Town path's zone stops this far short of the counter it leads to, in meters. */
const TOWN_PATH_SHORT_METERS = 0.4;
/** The room of the parked vehicle in Town, and the way it drives off ahead of it, in meters. */
const PARKING_WIDTH_METERS = 2.8;
const PARKING_LENGTH_METERS = 5;
const PARKING_WAY_OUT_METERS = 6;

/** A rectangle by its middle, the way its length runs, its width across and its length. */
export function stripOutline(middle: Pose, width: number, length: number): GroundSpot[] {
  return [
    localToWorld(middle, -width / 2, -length / 2),
    localToWorld(middle, width / 2, -length / 2),
    localToWorld(middle, width / 2, length / 2),
    localToWorld(middle, -width / 2, length / 2),
  ];
}

/** The ground a strip of a lot's paving covers, as drawn. */
export function pavingOutline(paving: LotPaving): GroundSpot[] {
  return stripOutline(paving, paving.width, paving.length);
}

/**
 * The way in a strip of a lot's paving opens: the strip and its mouth, the open ground from its
 * road end (+Z) across the shoulder to the road (a footpath stops at the shoulder's outer edge).
 */
export function wayOutline(paving: LotPaving): GroundSpot[] {
  if (paving.mouth <= 0) return pavingOutline(paving);
  const ahead = forwardOf(paving.heading);
  const middle = {
    x: paving.x + (ahead.x * paving.mouth) / 2,
    z: paving.z + (ahead.z * paving.mouth) / 2,
    heading: paving.heading,
  };
  return stripOutline(middle, paving.width, paving.length + paving.mouth);
}

/** The ways in of one lot: its paving, each serving the house and the car parked on it. */
export function lotAccessZones(lot: RoadsideLot): AccessZone[] {
  const cars = lot.props.filter((piece) => piece.model.startsWith('ambient-car'));
  return lot.paving.map((paving, index) => ({
    kind: paving.kind,
    id: `${lot.id}:${paving.kind}${index}`,
    outline: wayOutline(paving),
    serves: [lot.building.outline, ...cars.map((car) => car.outline)],
  }));
}

/** The convex hull of points on the ground (monotone chain), counter clockwise. */
function hull(points: readonly Place[]): GroundSpot[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.z - b.z);
  const cross = (o: Place, a: Place, b: Place) =>
    (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lower: Place[] = [];
  for (const point of sorted) {
    while (lower.length >= 2) {
      const a = lower[lower.length - 2];
      const b = lower[lower.length - 1];
      if (a === undefined || b === undefined || cross(a, b, point) > 0) break;
      lower.pop();
    }
    lower.push(point);
  }
  const upper: Place[] = [];
  for (const point of [...sorted].reverse()) {
    while (upper.length >= 2) {
      const a = upper[upper.length - 2];
      const b = upper[upper.length - 1];
      if (a === undefined || b === undefined || cross(a, b, point) > 0) break;
      upper.pop();
    }
    upper.push(point);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)].map(({ x, z }) => ({ x, z }));
}

/** The width of a road's surface at a distance along it. */
function roadWidthAt(lakeId: Junction['roads'][number]['lakeId'], meters: number): number {
  const road = roadOf(lakeId);
  let previous = road[0];
  for (const point of road) {
    if (point.meters >= meters) return Math.max(point.width, previous?.width ?? 0);
    previous = point;
  }
  return previous?.width ?? 0;
}

/**
 * The mouth of a junction: the crossing and its corners up to `JUNCTION_MOUTH_METERS` along each
 * road, as wide as the carriageway and its shoulder. Nothing blocks a turn or the view across it.
 */
export function junctionMouth(junction: Junction): GroundSpot[] {
  const corners: Place[] = [];
  for (const road of junction.roads) {
    const meters = road.meters + road.direction * JUNCTION_MOUTH_METERS;
    const center = pointAlong(road.lakeId, meters);
    const half = roadWidthAt(road.lakeId, meters) / 2 + TRAFFIC_SHOULDER_METERS;
    const across = { x: Math.cos(center.heading), z: -Math.sin(center.heading) };
    corners.push(
      { x: center.x + across.x * half, z: center.z + across.z * half },
      { x: center.x - across.x * half, z: center.z - across.z * half },
    );
  }
  return hull(corners);
}

let fixed: readonly AccessZone[] | undefined;

/** The ways in that do not come from the lots: Town's paths and parking, the junction mouths. */
export function fixedAccessZones(): readonly AccessZone[] {
  if (fixed !== undefined) return fixed;
  const zones: AccessZone[] = [];
  for (const junction of roadJunctions()) {
    zones.push({ kind: 'junction', id: junction.id, outline: junctionMouth(junction), serves: [] });
  }
  const town = placeOf(0);
  for (const id of TOWN_PATHS) {
    const building = townBuilding(id);
    // As `town-models.ts` lays it: from the rim of the square to the building's entrance, here
    // stopping a step short of it or of the building's footprint, whichever reaches out farther
    // (the footprint is the layout's box, which may stand past the model's front wall), so the
    // building is never in its own way in.
    const entrance = entranceOf(id) ?? { x: 0, z: building.depth / 2 };
    const reach = Math.max(entrance.z, building.depth / 2) + TOWN_PATH_SHORT_METERS;
    const front = localToWorld(building.pose, entrance.x, reach);
    const dx = front.x - town.x;
    const dz = front.z - town.z;
    const distance = Math.hypot(dx, dz);
    const start = SQUARE_RADIUS_METERS - 1;
    const share = (start + distance) / 2 / distance;
    const middle = { x: town.x + dx * share, z: town.z + dz * share, heading: headingOf(dx, dz) };
    zones.push({
      kind: 'townPath',
      id: `town-path:${id}`,
      outline: stripOutline(middle, TOWN_PATH_WIDTH_METERS, distance - start),
      serves: [],
    });
  }
  // The parked vehicle's spot and the way it drives off ahead.
  const reach = PARKING_LENGTH_METERS / 2 + PARKING_WAY_OUT_METERS;
  const middle = localToWorld(TOWN_PARKING, 0, (reach - PARKING_LENGTH_METERS / 2) / 2);
  zones.push({
    kind: 'parking',
    id: 'town-parking',
    outline: stripOutline(
      { ...middle, heading: TOWN_PARKING.heading },
      PARKING_WIDTH_METERS,
      PARKING_LENGTH_METERS / 2 + reach,
    ),
    serves: [],
  });
  fixed = zones;
  return zones;
}

/** The distance from a point to a convex outline; 0 inside. */
export function distanceToOutline(outline: readonly GroundSpot[], x: number, z: number): number {
  let inside = true;
  let sign = 0;
  let nearest = Infinity;
  for (let index = 0; index < outline.length; index += 1) {
    const a = outline[index];
    const b = outline[(index + 1) % outline.length];
    if (a === undefined || b === undefined) continue;
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const cross = ex * (z - a.z) - ez * (x - a.x);
    if (Math.abs(cross) > 1e-12) {
      if (sign === 0) sign = Math.sign(cross);
      else if (Math.sign(cross) !== sign) inside = false;
    }
    const length = ex * ex + ez * ez;
    const share =
      length === 0 ? 0 : Math.min(1, Math.max(0, ((x - a.x) * ex + (z - a.z) * ez) / length));
    nearest = Math.min(nearest, Math.hypot(a.x + ex * share - x, a.z + ez * share - z));
  }
  return inside ? 0 : nearest;
}
