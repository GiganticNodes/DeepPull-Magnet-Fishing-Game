import { GRID_SIZE, LAKE_CELL_METERS, LAKE_FRAME, cellIndex, cellRing } from '@deeppull/game-data';

import { frameToWorld, worldToFrame, type LocationFrame } from '../locations/location-data.ts';
import { forwardOf, headingOf, type Place, type Pose } from '../world-layout.ts';

/**
 * Where a throw lands and which cell of the lake it names (PRD 5.2 and 8.4). The fishing grid
 * of every lake is the core square of its location (`LAKE_FRAME.coreHalf` around the frame
 * origin, `LAKE_CELL_METERS` per cell), laid out as the old lake view drew it: column 0 on the
 * left and column 11 on the right as seen from the landing, row 0 at the far shore and row 11
 * on the near side. The cell index is `row * GRID_SIZE + column` (`cellIndex(column, row)`).
 *
 * Pure presentation: the landing point only chooses the cell the `cast` transaction names. The
 * contract checks the cell's zone against the cable, its cooldown, and the interval; nothing
 * here decides an outcome.
 */

/** The water a throw is aimed over: the lake's frame and where the angler stands. */
export interface AimSite {
  readonly frame: LocationFrame;
  /** The angler's stance on the ground, facing the middle of the grid. */
  readonly stance: Pose;
}

/** Where the throw goes: a world heading from the stance and a distance over the water. */
export interface Aim {
  /** World heading of the throw (`forwardOf`): a larger heading turns to the angler's left. */
  readonly heading: number;
  /** Meters from the stance to the landing point, on the ground plane. */
  readonly distance: number;
}

/** The shortest throw: the magnet clears the bank or the jetty edge. */
export const MIN_THROW_METERS = 2;
/** The longest throw reaches this far past the farthest corner of the grid. */
export const THROW_MARGIN_METERS = 1.5;
/** The aim turns at most this far either side of the stance's heading, in radians. */
export const AIM_SWING = (115 * Math.PI) / 180;

/** The throw range at one site. */
export interface AimLimits {
  readonly minDistance: number;
  readonly maxDistance: number;
  /** The stance's heading: the middle of the swing. */
  readonly middle: number;
  readonly swing: number;
}

const HALF = LAKE_FRAME.coreHalf;

/** The corners of the grid in frame coordinates. */
const CORNERS: readonly (readonly [number, number])[] = [
  [-HALF, -HALF],
  [HALF, -HALF],
  [HALF, HALF],
  [-HALF, HALF],
];

/** The smallest signed angle from `a` to `b`, in (-PI, PI]. */
export function angleGap(a: number, b: number): number {
  return headingOf(Math.sin(b - a), Math.cos(b - a));
}

/**
 * The throw range at a site: from `MIN_THROW_METERS` to just past the farthest corner of the
 * grid, so every one of the 144 cells can be reached by a throw from the stance.
 */
export function aimLimits(site: AimSite): AimLimits {
  let farthest = 0;
  for (const [across, toward] of CORNERS) {
    const corner = frameToWorld(site.frame, across, toward);
    farthest = Math.max(farthest, Math.hypot(corner.x - site.stance.x, corner.z - site.stance.z));
  }
  return {
    minDistance: MIN_THROW_METERS,
    maxDistance: farthest + THROW_MARGIN_METERS,
    middle: site.stance.heading,
    swing: AIM_SWING,
  };
}

/** The aim held inside the range of a site. */
export function clampAim(limits: AimLimits, aim: Aim): Aim {
  const gap = angleGap(limits.middle, aim.heading);
  const turned = Math.max(-limits.swing, Math.min(limits.swing, gap));
  const distance = Number.isFinite(aim.distance) ? aim.distance : limits.minDistance;
  return {
    heading: headingOf(Math.sin(limits.middle + turned), Math.cos(limits.middle + turned)),
    distance: Math.max(limits.minDistance, Math.min(limits.maxDistance, distance)),
  };
}

/** The point on the water where a throw with this aim lands. */
export function landingPoint(site: AimSite, aim: Aim): Place {
  const forward = forwardOf(aim.heading);
  return {
    x: site.stance.x + forward.x * aim.distance,
    z: site.stance.z + forward.z * aim.distance,
  };
}

/** The aim that lands on a world point. */
export function aimAt(site: AimSite, point: Place): Aim {
  const dx = point.x - site.stance.x;
  const dz = point.z - site.stance.z;
  return { heading: headingOf(dx, dz), distance: Math.hypot(dx, dz) };
}

/** Column and row of the grid under a frame point; undefined off the grid. */
export function gridSpot(
  across: number,
  toward: number,
): { readonly column: number; readonly row: number } | undefined {
  if (!Number.isFinite(across) || !Number.isFinite(toward)) return undefined;
  const column = Math.floor((across + HALF) / LAKE_CELL_METERS);
  const row = Math.floor((HALF - toward) / LAKE_CELL_METERS);
  if (column < 0 || column >= GRID_SIZE || row < 0 || row >= GRID_SIZE) return undefined;
  return { column, row };
}

/** The cell under a world point, or undefined when the point is off the fishing grid. */
export function cellAtPoint(frame: LocationFrame, x: number, z: number): number | undefined {
  const { across, toward } = worldToFrame(frame, x, z);
  const spot = gridSpot(across, toward);
  return spot === undefined ? undefined : cellIndex(spot.column, spot.row);
}

/** The middle of a cell in frame coordinates. */
export function cellCenterInFrame(cell: number): {
  readonly across: number;
  readonly toward: number;
} {
  const column = cell % GRID_SIZE;
  const row = Math.floor(cell / GRID_SIZE);
  return {
    across: (column + 0.5) * LAKE_CELL_METERS - HALF,
    toward: HALF - (row + 0.5) * LAKE_CELL_METERS,
  };
}

/** The middle of a cell in the world. */
export function cellCenterPoint(frame: LocationFrame, cell: number): Place {
  const { across, toward } = cellCenterInFrame(cell);
  return frameToWorld(frame, across, toward);
}

/** The cell the throw lands on, or undefined when it lands off the grid. */
export function aimedCell(site: AimSite, aim: Aim): number | undefined {
  const point = landingPoint(site, aim);
  return cellAtPoint(site.frame, point.x, point.z);
}

/**
 * Where the aim rests when the angler takes out the magnet: on the nearest cell of the second
 * ring, a Shore cell that every cable reaches and that lies clear of the bank.
 */
export function restingAim(site: AimSite): Aim {
  let best: Place | undefined;
  let bestDistance = Infinity;
  for (let cell = 0; cell < GRID_SIZE * GRID_SIZE; cell += 1) {
    if (cellRing(cell) !== 1) continue;
    const center = cellCenterPoint(site.frame, cell);
    const distance = Math.hypot(center.x - site.stance.x, center.z - site.stance.z);
    if (distance < bestDistance) {
      best = center;
      bestDistance = distance;
    }
  }
  const limits = aimLimits(site);
  return clampAim(
    limits,
    best === undefined ? { heading: limits.middle, distance: 8 } : aimAt(site, best),
  );
}
