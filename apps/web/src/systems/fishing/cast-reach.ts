import {
  CABLE_LEVELS,
  CABLE_REACH_CELLS,
  CELL_COUNT,
  LAKE_CELL_METERS,
  LAKE_FRAME,
  cableLevelToReach,
  forLevel,
  nearestShoreCell,
  withinCableReach,
  type CableLevel,
} from '@deeppull/game-data';

import { frameToWorld, worldToFrame, type LocationFrame } from '../locations/location-data.ts';
import type { Place } from '../world-layout.ts';
import {
  aimAt,
  cellAtPoint,
  cellCenterInFrame,
  cellCenterPoint,
  clampAim,
  landingPoint,
  type Aim,
  type AimLimits,
  type AimSite,
} from './aim.ts';

/**
 * How far the cable reaches from where the angler stands (PRD 5.2 and 8.4, ADR 0016). The cast
 * names the shore cell nearest the angler's real position (its anchor), and the contract lets the
 * cable reach every cell whose middle lies within the cable's reach of the anchor's middle. Here
 * the client keeps the aim inside that reach, so the far bank needs a walk and a near middle is in
 * reach when the cable is long enough, and draws the edge of the reach on the water.
 *
 * Every lake draws its grid at `LAKE_CELL_METERS` (3 m) per cell, so a cable reaches the same
 * meters at every lake: level 1 9 m, level 2 15 m, level 3 the whole lake.
 *
 * Presentation only: the contract checks the same rule on every cast.
 */

const HALF = LAKE_FRAME.coreHalf;

/** A cable level from the profile's number, held to 1 to 3. */
export function cableLevelOf(level: number): CableLevel {
  return CABLE_LEVELS.find((candidate) => candidate >= level) ?? 3;
}

/** Meters a cable of this level reaches from the middle of the anchor cell. */
export function cableReachMeters(level: number): number {
  return forLevel(CABLE_REACH_CELLS, cableLevelOf(level)) * LAKE_CELL_METERS;
}

/** The shore cell a player standing at a world point casts from: the one nearest to it. */
export function anchorCellAt(frame: LocationFrame, x: number, z: number): number {
  const { across, toward } = worldToFrame(frame, x, z);
  return nearestShoreCell((across + HALF) / LAKE_CELL_METERS, (HALF - toward) / LAKE_CELL_METERS);
}

/** The shore cell the angler at a site casts from. */
export function castAnchor(site: AimSite): number {
  return anchorCellAt(site.frame, site.stance.x, site.stance.z);
}

/** True when the cable reaches `cell` from the anchor, by the contract's rule. */
export function cellInReach(anchor: number, cell: number, cableLevel: number): boolean {
  return withinCableReach(anchor, cell, cableLevelOf(cableLevel));
}

/**
 * True when a landing point is within reach: its cell is reached, or it lies off the grid (the
 * bank in front of the angler) inside the reach circle. An off grid point is refused as such
 * (`offGrid`), not as out of reach.
 */
export function pointInReach(
  frame: LocationFrame,
  point: Place,
  anchor: number,
  cableLevel: number,
): boolean {
  const cell = cellAtPoint(frame, point.x, point.z);
  if (cell !== undefined) return cellInReach(anchor, cell, cableLevel);
  const center = cellCenterPoint(frame, anchor);
  return Math.hypot(point.x - center.x, point.z - center.z) <= cableReachMeters(cableLevel);
}

/** Meters the clamp steps back along the aim while it looks for water in reach. */
const CLAMP_STEP_METERS = 0.1;

/** The aim held inside the cable's reach. */
export interface ReachClamp {
  readonly aim: Aim;
  /** True when the aim asked for was out of reach and was pulled in. */
  readonly pushed: boolean;
}

/**
 * The aim held inside the cable's reach (ADR 0016). An aim in reach is kept. One past it is
 * pulled in along its own heading to the farthest point in reach; when no point of that heading
 * is in reach (the angler stands far back from the water), it goes to the reached cell nearest to
 * where it was aimed.
 */
export function clampToReach(
  site: AimSite,
  limits: AimLimits,
  aim: Aim,
  anchor: number,
  cableLevel: number,
): ReachClamp {
  if (pointInReach(site.frame, landingPoint(site, aim), anchor, cableLevel)) {
    return { aim, pushed: false };
  }
  for (
    let distance = aim.distance - CLAMP_STEP_METERS;
    distance >= limits.minDistance;
    distance -= CLAMP_STEP_METERS
  ) {
    const candidate = clampAim(limits, { heading: aim.heading, distance });
    if (pointInReach(site.frame, landingPoint(site, candidate), anchor, cableLevel)) {
      return { aim: candidate, pushed: true };
    }
  }
  const wanted = landingPoint(site, aim);
  let best: Aim | undefined;
  let bestAway = Infinity;
  for (let cell = 0; cell < CELL_COUNT; cell += 1) {
    if (!cellInReach(anchor, cell, cableLevel)) continue;
    const center = cellCenterPoint(site.frame, cell);
    const candidate = clampAim(limits, aimAt(site, center));
    const landed = landingPoint(site, candidate);
    if (cellAtPoint(site.frame, landed.x, landed.z) !== cell) continue;
    const away = Math.hypot(center.x - wanted.x, center.z - wanted.z);
    if (away < bestAway) {
      best = candidate;
      bestAway = away;
    }
  }
  return { aim: best ?? aim, pushed: true };
}

/**
 * The cable level the aimed point asks for from this anchor: undefined when no level reaches
 * it from here (off the grid), else the lowest level that does.
 */
export function levelForPoint(
  frame: LocationFrame,
  point: Place,
  anchor: number,
): CableLevel | undefined {
  const cell = cellAtPoint(frame, point.x, point.z);
  return cell === undefined ? undefined : cableLevelToReach(anchor, cell);
}

/** Segments of the reach circle; the arc keeps the ones over the grid. */
const ARC_SEGMENTS = 120;
/** Width of the drawn edge of the reach, in meters. */
export const REACH_EDGE_METERS = 0.14;

/**
 * The edge of the reach on the water, as quads in world meters (four corners each, inner then
 * outer). Only the part over the fishing grid is drawn: the circle continues over the bank behind
 * the angler, where it means nothing. Empty when the cable reaches the whole grid from here.
 */
export function reachArc(
  frame: LocationFrame,
  anchor: number,
  cableLevel: number,
): readonly (readonly [Place, Place, Place, Place])[] {
  const center = cellCenterInFrame(anchor);
  const radius = cableReachMeters(cableLevel);
  const inner = radius - REACH_EDGE_METERS / 2;
  const outer = radius + REACH_EDGE_METERS / 2;
  const onGrid = (across: number, toward: number): boolean =>
    Math.abs(across) <= HALF && Math.abs(toward) <= HALF;
  const quads: [Place, Place, Place, Place][] = [];
  for (let segment = 0; segment < ARC_SEGMENTS; segment += 1) {
    const a = (segment / ARC_SEGMENTS) * Math.PI * 2;
    const b = ((segment + 1) / ARC_SEGMENTS) * Math.PI * 2;
    const ends = [a, b].map((angle) => ({
      across: center.across + Math.cos(angle) * radius,
      toward: center.toward + Math.sin(angle) * radius,
    }));
    if (!ends.every((end) => onGrid(end.across, end.toward))) continue;
    const corner = (angle: number, r: number): Place =>
      frameToWorld(frame, center.across + Math.cos(angle) * r, center.toward + Math.sin(angle) * r);
    quads.push([corner(a, inner), corner(b, inner), corner(b, outer), corner(a, outer)]);
  }
  return quads;
}
