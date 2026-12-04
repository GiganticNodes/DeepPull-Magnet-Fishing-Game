import { type LakeId } from '@deeppull/game-data';

import {
  LAKE_AREA_RADIUS_METERS,
  TOWN_RADIUS_METERS,
  areaAt,
  bridgeOf,
  forwardOf,
  headingOf,
  pointAlong,
  roadEdgeDistance,
  roadLength,
  roadOf,
  type Pose,
} from '../world-layout.ts';
import { groundHeight } from './ground.ts';

/**
 * Road furniture (PRD 15.3 group 2): lamp posts along the roads out of Town and along the
 * urban road to City River, fences along the farmland of Village Pond, and the two road signs
 * the rules of PRD 5.1 need: the weight limit at both ends of the old bridge and the narrow
 * road warning where the forest track to Forest Lake begins. Placed along the roads, never on
 * one and never inside Town or a lake area. Pure and deterministic.
 */

/** A prop on the ground: where it stands, the way its front (+Z) faces, and its height. */
export interface PropPose extends Pose {
  readonly y: number;
}

/** A fence panel: from its pose along its heading for `length` meters. */
export interface FencePose extends PropPose {
  readonly length: number;
}

export type RoadSignKind = 'weightLimit' | 'narrowRoad';

export interface RoadSign {
  readonly kind: RoadSignKind;
  readonly pose: PropPose;
}

/** Lamp posts stand this far from the edge of the road surface. */
export const LAMP_SETBACK_METERS = 1.4;
/** Fences run this far from the edge of the road surface. */
export const FENCE_SETBACK_METERS = 4.5;
/** Signs stand this far from the edge of the road surface. */
export const SIGN_SETBACK_METERS = 1.3;
/** Length of one fence panel. */
export const FENCE_PANEL_METERS = 3;

const LAMP_SPACING_METERS = 30;
/** Every road gets lamps for this stretch past the edge of Town. */
const OUTSKIRTS_METERS = 300;
const FOREST_LIGHTS_METERS = 70;
/** The urban road to City River is lit from here to its lake area. */
const CITY_LIGHTS_FROM_METERS = 640;
const CITY_LAMP_SPACING_METERS = 36;
/** Nothing but the bridge's own props within this distance of the bridge. */
const BRIDGE_CLEAR_METERS = 10;
/** Where the narrow road sign stands on the Forest Lake road, before it narrows. */
const NARROW_SIGN_METERS = 96;
/** Weight limit signs stand this far before each end of the bridge. */
const BRIDGE_SIGN_METERS = 9;

/** The unit vector to the right of the way of travel at a point of a road. */
function rightAt(lakeId: LakeId, meters: number): { x: number; z: number } {
  const forward = forwardOf(pointAlong(lakeId, meters).heading);
  return { x: -forward.z, z: forward.x };
}

/** The width of a road's surface at a distance along it, between its points as the ribbon is. */
function widthAt(lakeId: LakeId, meters: number): number {
  const road = roadOf(lakeId);
  let previous = road[0];
  for (const point of road) {
    if (point.meters >= meters) {
      if (previous === undefined || point.meters === previous.meters) return point.width;
      const share = (meters - previous.meters) / (point.meters - previous.meters);
      return previous.width + (point.width - previous.width) * share;
    }
    previous = point;
  }
  return previous?.width ?? 0;
}

/** The half width of a road at a distance along it. */
function halfWidthAt(lakeId: LakeId, meters: number): number {
  return widthAt(lakeId, meters) / 2;
}

/**
 * A point beside a road: `meters` along it, `setback` meters past the edge of its surface on
 * the right (`side` 1) or left (`side` -1).
 */
export function besideRoad(
  lakeId: LakeId,
  meters: number,
  side: 1 | -1,
  setback: number,
): { x: number; z: number } {
  const center = pointAlong(lakeId, meters);
  const right = rightAt(lakeId, meters);
  const offset = side * (halfWidthAt(lakeId, meters) + setback);
  return { x: center.x + right.x * offset, z: center.z + right.z * offset };
}

/** Steps of the search for a lamp's setback where the road widens beside it. */
const LAMP_STEP_METERS = 0.02;
const LAMP_MAX_STEPS = 200;

/**
 * A street lamp beside a road (Town's, the roads', and the lots'): `meters` along the curved
 * center line, on `side`, facing the road at a right angle, `LAMP_SETBACK_METERS` from the
 * nearest edge of any road surface (where the deck of the bridge meets the wider asphalt, or
 * near the junction, the nearest edge is not the one straight across), so its arm hangs the
 * lantern just over the edge line on every bend.
 */
export function roadsideLampPose(lakeId: LakeId, meters: number, side: 1 | -1): PropPose {
  const center = pointAlong(lakeId, meters);
  const right = rightAt(lakeId, meters);
  let offset = halfWidthAt(lakeId, meters) + LAMP_SETBACK_METERS;
  let x = center.x + right.x * side * offset;
  let z = center.z + right.z * side * offset;
  for (let step = 0; step < LAMP_MAX_STEPS; step += 1) {
    if (roadEdgeDistance(x, z) >= LAMP_SETBACK_METERS - LAMP_STEP_METERS / 2) break;
    offset += LAMP_STEP_METERS;
    x = center.x + right.x * side * offset;
    z = center.z + right.z * side * offset;
  }
  return { x, z, y: groundHeight(x, z), heading: headingOf(-side * right.x, -side * right.z) };
}

function nearBridge(lakeId: LakeId, meters: number): boolean {
  const bridge = bridgeOf(lakeId);
  return (
    bridge !== undefined &&
    meters >= bridge.start - BRIDGE_CLEAR_METERS &&
    meters <= bridge.end + BRIDGE_CLEAR_METERS
  );
}

/** The distance along a road where its lake area begins. */
function areaStart(lakeId: LakeId): number {
  return roadLength(lakeId) - LAKE_AREA_RADIUS_METERS + 20;
}

function lampAt(lakeId: LakeId, meters: number, side: 1 | -1): PropPose | undefined {
  if (nearBridge(lakeId, meters)) return undefined;
  // The lamp's arm (+Z) reaches over the road.
  const lamp = roadsideLampPose(lakeId, meters, side);
  if (areaAt(lamp.x, lamp.z) !== undefined) return undefined;
  if (roadEdgeDistance(lamp.x, lamp.z) < LAMP_SETBACK_METERS * 0.5) return undefined;
  return lamp;
}

let lamps: readonly PropPose[] | undefined;

/** Every lamp post of the region. */
export function lampPosts(): readonly PropPose[] {
  if (lamps !== undefined) return lamps;
  const found: PropPose[] = [];
  const roads: readonly LakeId[] = [1, 2, 3, 4];
  for (const lakeId of roads) {
    // The forest track stays dark once it leaves the edge of Town.
    const end = TOWN_RADIUS_METERS + (lakeId === 2 ? FOREST_LIGHTS_METERS : OUTSKIRTS_METERS);
    for (let meters = TOWN_RADIUS_METERS + 8; meters <= end; meters += LAMP_SPACING_METERS) {
      const lamp = lampAt(lakeId, meters, 1);
      if (lamp !== undefined) found.push(lamp);
    }
  }
  for (
    let meters = CITY_LIGHTS_FROM_METERS;
    meters < areaStart(3);
    meters += CITY_LAMP_SPACING_METERS
  ) {
    const lamp = lampAt(3, meters, -1);
    if (lamp !== undefined) found.push(lamp);
  }
  // One lamp at each end of the bridge, on opposite sides.
  const bridge = bridgeOf(1);
  if (bridge !== undefined) {
    for (const [meters, side] of [
      [bridge.start - 3, -1],
      [bridge.end + 3, 1],
    ] as const) {
      found.push(roadsideLampPose(1, meters, side));
    }
  }
  lamps = found;
  return found;
}

/** Stretches of road with fences on both sides: farmland around Village Pond and south of Town. */
const FENCED: readonly { lakeId: LakeId; from: number; to: number; sides: readonly (1 | -1)[] }[] =
  [
    { lakeId: 1, from: 430, to: 740, sides: [1, -1] },
    { lakeId: 3, from: 150, to: 330, sides: [-1] },
    { lakeId: 4, from: 180, to: 300, sides: [1] },
  ];
/** Every so many panels a fence has a gap, like a gate into the field. */
const GATE_EVERY = 14;

let fences: readonly FencePose[] | undefined;

/** Every fence panel of the region. */
export function fencePanels(): readonly FencePose[] {
  if (fences !== undefined) return fences;
  const found: FencePose[] = [];
  for (const { lakeId, from, to, sides } of FENCED) {
    for (const side of sides) {
      let panel = 0;
      for (let meters = from; meters + FENCE_PANEL_METERS <= to; meters += FENCE_PANEL_METERS) {
        panel += 1;
        if (panel % GATE_EVERY === 0 || nearBridge(lakeId, meters)) continue;
        const start = besideRoad(lakeId, meters, side, FENCE_SETBACK_METERS);
        const end = besideRoad(lakeId, meters + FENCE_PANEL_METERS, side, FENCE_SETBACK_METERS);
        if (areaAt(start.x, start.z) !== undefined || areaAt(end.x, end.z) !== undefined) continue;
        const length = Math.hypot(end.x - start.x, end.z - start.z);
        found.push({
          x: start.x,
          z: start.z,
          y: groundHeight((start.x + end.x) / 2, (start.z + end.z) / 2),
          heading: headingOf(end.x - start.x, end.z - start.z),
          length,
        });
      }
    }
  }
  fences = found;
  return found;
}

function signAt(lakeId: LakeId, meters: number, facingTown: boolean, kind: RoadSignKind): RoadSign {
  // A sign for traffic toward the lake stands on its right and faces back toward Town.
  const side = facingTown ? 1 : -1;
  const spot = besideRoad(lakeId, meters, side, SIGN_SETBACK_METERS);
  const heading = pointAlong(lakeId, meters).heading + (facingTown ? Math.PI : 0);
  return {
    kind,
    pose: { x: spot.x, z: spot.z, y: groundHeight(spot.x, spot.z), heading },
  };
}

/** The road signs: a weight limit before each end of the bridge, and the narrow road warning. */
export function roadSigns(): readonly RoadSign[] {
  const signs: RoadSign[] = [signAt(2, NARROW_SIGN_METERS, true, 'narrowRoad')];
  const bridge = bridgeOf(1);
  if (bridge !== undefined) {
    signs.push(signAt(1, bridge.start - BRIDGE_SIGN_METERS, true, 'weightLimit'));
    signs.push(signAt(1, bridge.end + BRIDGE_SIGN_METERS, false, 'weightLimit'));
  }
  return signs;
}

/** Where the bridge stands: the middle of its span, facing along the road toward the lake. */
export function bridgePose(): (PropPose & { readonly length: number }) | undefined {
  const bridge = bridgeOf(1);
  if (bridge === undefined) return undefined;
  const start = pointAlong(1, bridge.start);
  const end = pointAlong(1, bridge.end);
  return {
    x: (start.x + end.x) / 2,
    z: (start.z + end.z) / 2,
    y: 0,
    heading: headingOf(end.x - start.x, end.z - start.z),
    length: Math.hypot(end.x - start.x, end.z - start.z),
  };
}
