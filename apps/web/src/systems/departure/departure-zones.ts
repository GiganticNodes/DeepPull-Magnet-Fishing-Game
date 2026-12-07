import { LAKE_IDS, type LakeId, type LocationId } from '@deeppull/game-data';

import { areaRadius, placeOf, roadOf, type Place } from '../world-layout.ts';

/**
 * Where the player is on the road graph, for the departure trigger (ADR 0018). The region is a
 * star: every road runs from the town junction to one lake and ends there, so outside Town a road
 * leads to one lake only, and a lake's road leads only back to the junction. Pure; public
 * geometry only.
 *
 * - `town`: inside the Town area;
 * - `lake`: inside a lake's area;
 * - `road`: outside every area, on the corridor of a lake's road (`meters` from the junction);
 * - `wild`: anywhere else (fields, hills, off road).
 */
export type DepartureZone =
  | { readonly kind: 'town' }
  | { readonly kind: 'lake'; readonly lakeId: LakeId }
  | { readonly kind: 'road'; readonly lakeId: LakeId; readonly meters: number }
  | { readonly kind: 'wild' };

/** A place counts as entered only this far inside its area's edge, in meters. */
export const AREA_ENTER_SLACK_METERS = 5;
/** A place counts as left only this far outside its area's edge, in meters. */
export const AREA_LEAVE_SLACK_METERS = 10;
/** The corridor of a road reaches this far past the edge of its carriageway, in meters. */
export const ROAD_CORRIDOR_METERS = 10;

const PLACES: readonly LocationId[] = [0, ...LAKE_IDS];

/** Meters from a point to the edge of a place's area: negative inside. */
export function edgeDistance(place: LocationId, point: Place): number {
  const center = placeOf(place);
  return Math.hypot(point.x - center.x, point.z - center.z) - areaRadius(place);
}

/** The place a zone stands in, if it is an area. */
export function zonePlace(zone: DepartureZone): LocationId | undefined {
  if (zone.kind === 'town') return 0;
  if (zone.kind === 'lake') return zone.lakeId;
  return undefined;
}

function areaZone(place: LocationId): DepartureZone {
  return place === 0 ? { kind: 'town' } : { kind: 'lake', lakeId: place };
}

/** The road whose corridor holds a point, nearest first, with the meters along it. */
export function roadAt(
  point: Place,
): { readonly lakeId: LakeId; readonly meters: number } | undefined {
  let best: { lakeId: LakeId; meters: number } | undefined;
  let bestEdge = Infinity;
  for (const lakeId of LAKE_IDS) {
    const road = roadOf(lakeId);
    for (let index = 1; index < road.length; index += 1) {
      const a = road[index - 1];
      const b = road[index];
      if (a === undefined || b === undefined) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSquared = dx * dx + dz * dz;
      const share =
        lengthSquared === 0
          ? 0
          : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared));
      const distance = Math.hypot(point.x - (a.x + dx * share), point.z - (a.z + dz * share));
      const half = (a.width + (b.width - a.width) * share) / 2;
      const edge = distance - half;
      if (edge <= ROAD_CORRIDOR_METERS && edge < bestEdge) {
        bestEdge = edge;
        best = { lakeId, meters: a.meters + (b.meters - a.meters) * share };
      }
    }
  }
  return best;
}

/**
 * The zone of a point. The areas have a band at their edge: a player inside stays inside until
 * `AREA_LEAVE_SLACK_METERS` past the edge, and one outside enters only `AREA_ENTER_SLACK_METERS`
 * inside it, so a car turning at the edge does not cross back and forth.
 *
 * @param previous The zone of the last sample, if any.
 */
export function zoneAt(point: Place, previous?: DepartureZone): DepartureZone {
  const held = previous === undefined ? undefined : zonePlace(previous);
  if (held !== undefined && edgeDistance(held, point) <= AREA_LEAVE_SLACK_METERS) {
    return previous ?? areaZone(held);
  }
  const slack = previous === undefined ? 0 : AREA_ENTER_SLACK_METERS;
  const inside = PLACES.find((place) => edgeDistance(place, point) <= -slack);
  if (inside !== undefined) return areaZone(inside);
  // Between the bands of two areas (never: they lie far apart) or in the band of one the player
  // has not entered yet: on the road or in the wild.
  const road = roadAt(point);
  return road === undefined ? { kind: 'wild' } : { kind: 'road', ...road };
}
