import { LAKE_IDS, TOWN, lakeById, type LakeId } from '@deeppull/game-data';

import { headingOf, pointAlong, roadLength, type Place } from '../world-layout.ts';

/**
 * The junctions of the road network (presentation only, off chain): every place where roads
 * meet, with the roads that leave it and where each one leads. Every road starts at the town
 * junction; a road that starts on another road's center line away from its ends makes a side
 * road (a T-junction) there. The signposts stand only at junctions (`signposts.ts`), and the
 * placement keeps every junction mouth open (`access.ts`). Pure and deterministic.
 */

/** One road leaving a junction. */
export interface JunctionRoad {
  readonly lakeId: LakeId;
  /** The heading of the road as it leaves the junction. */
  readonly heading: number;
  /** Where the junction is along this road, in meters from the road's start. */
  readonly meters: number;
  /** 1 when leaving the junction runs toward the road's lake, -1 toward its start. */
  readonly direction: 1 | -1;
  /** The place the road leads to, as the game names it. */
  readonly leadsTo: string;
}

export interface Junction {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly roads: readonly JunctionRoad[];
}

/** Road ends closer than this make one junction. */
const SAME_PLACE_METERS = 2;
/** The heading of a road leaving a junction is read this far from its middle. */
const LEAVE_METERS = 12;
/** A side road's start this close to another road's center line joins it. */
const JOIN_METERS = 1.5;
/** Steps of the search along a road for a side road's join. */
const JOIN_STEP_METERS = 0.5;

function leaving(lakeId: LakeId, meters: number, direction: 1 | -1, from: Place): JunctionRoad {
  const toward = pointAlong(lakeId, meters + direction * LEAVE_METERS);
  return {
    lakeId,
    heading: headingOf(toward.x - from.x, toward.z - from.z),
    meters,
    direction,
    leadsTo: direction > 0 ? lakeById(lakeId).name : TOWN.name,
  };
}

/** The nearest point of a road's center line to a place, away from its ends, or undefined. */
function joinOn(lakeId: LakeId, at: Place): number | undefined {
  const length = roadLength(lakeId);
  let best: { meters: number; distance: number } | undefined;
  for (let meters = LEAVE_METERS; meters <= length - LEAVE_METERS; meters += JOIN_STEP_METERS) {
    const point = pointAlong(lakeId, meters);
    const distance = Math.hypot(point.x - at.x, point.z - at.z);
    if (distance <= JOIN_METERS && (best === undefined || distance < best.distance)) {
      best = { meters, distance };
    }
  }
  return best?.meters;
}

/** Finds the junctions of a set of roads. */
export function findJunctions(roads: readonly LakeId[]): Junction[] {
  const junctions: { x: number; z: number; roads: JunctionRoad[] }[] = [];
  for (const lakeId of roads) {
    const start = pointAlong(lakeId, 0);
    const shared = junctions.find(
      (junction) => Math.hypot(junction.x - start.x, junction.z - start.z) <= SAME_PLACE_METERS,
    );
    if (shared !== undefined) {
      shared.roads.push(leaving(lakeId, 0, 1, shared));
      continue;
    }
    // A side road: its start lies on another road's center line.
    let joined = false;
    for (const other of roads) {
      if (other === lakeId) continue;
      const meters = joinOn(other, start);
      if (meters === undefined) continue;
      const at = pointAlong(other, meters);
      junctions.push({
        x: at.x,
        z: at.z,
        roads: [
          leaving(other, meters, 1, at),
          leaving(other, meters, -1, at),
          leaving(lakeId, 0, 1, at),
        ],
      });
      joined = true;
      break;
    }
    if (!joined) junctions.push({ x: start.x, z: start.z, roads: [leaving(lakeId, 0, 1, start)] });
  }
  return junctions
    .filter((junction) => junction.roads.length >= 3)
    .map((junction, index) => ({ id: `junction-${index}`, ...junction }));
}

let found: readonly Junction[] | undefined;

/** The junctions of the region's roads. */
export function roadJunctions(): readonly Junction[] {
  found ??= findJunctions(LAKE_IDS);
  return found;
}
