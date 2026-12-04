import {
  lakeOfLocation,
  parseShippedLocation,
  type LakeId,
  type LocationSlug,
  type ShippedLocation,
  type ShippedPlacement,
} from '@deeppull/game-data';

import {
  LAKE_AREA_RADIUS_METERS,
  bridgeOf,
  forwardOf,
  headingOf,
  lakeSite,
  pointAlong,
  type Place,
} from '../world-layout.ts';

/**
 * The fishing locations built in Blender, as the game reads them from
 * `/assets/locations/<slug>.json` (written by `tools/asset-pipeline` with the contract of
 * `@deeppull/game-data`, which this module reads it with). Pure: parsing, the location frame
 * and its conversion to the world, the angler's stance, the footing at a location, and where the
 * region gives way to a location.
 *
 * The frame (brief of the location lanes, the same in all three): `across` is positive to the
 * right as seen from the road landing, `up` is height, and `toward` is positive toward the far
 * shore. A lake location's origin is `lakeSite(lakeId).center` and its forward is the site
 * heading; Bridge Creek's origin is the middle of the bridge span of the Village Pond road and
 * its forward the road's heading there. A world point is `origin + right * across + forward *
 * toward`. Every lane exports with the same rotation convention: `rotationY` 0 means the
 * asset's own front faces the landing, and a model's front is +Z in its file, so inside a group
 * at the origin turned by the heading a placement sits at `(-across, up, toward)` turned by
 * `rotationY + PI`.
 */

export type { SectionPoint } from '@deeppull/game-data';

/** A point of a water outline: `across` and `toward`, in meters. */
export type FramePoint = readonly [across: number, toward: number];

/** A placement of a location: where an asset stands and the model the game loads for it. */
export type LocationPlacement = ShippedPlacement;

/**
 * A location as the game reads it: the shipped layout of `@deeppull/game-data` (the contract the
 * asset pipeline checks and writes), with the Bridge Creek span on the bridge of this region.
 */
export type LocationData = ShippedLocation;

/** A layout the game cannot use: the message names the value. */
export class LocationDataError extends Error {
  constructor(slug: LocationSlug, message: string) {
    super(`${slug}: ${message}`);
    this.name = 'LocationDataError';
  }
}

/**
 * Reads a location JSON with the shared contract (`parseShippedLocation`). Throws a
 * `LocationDataError` that names every error for anything the game cannot place, and for a
 * Bridge Creek span other than the bridge of `world-layout.ts`.
 */
export function parseLocation(raw: unknown, slug: LocationSlug): LocationData {
  const { location, issues } = parseShippedLocation(raw, slug);
  const errors = issues.filter((issue) => issue.severity === 'error');
  if (location === undefined || errors.length > 0) {
    const reasons = errors.map(
      (issue) => `${issue.path === '' ? '' : `${issue.path} `}${issue.message}`,
    );
    throw new LocationDataError(slug, reasons.join(' ') || 'the layout cannot be read.');
  }
  if (location.span !== null) {
    const bridge = bridgeOf(1);
    const [start, end] = location.span.roadMeters;
    if (start !== bridge?.start || end !== bridge.end) {
      throw new LocationDataError(
        slug,
        `span must be the bridge of the Village Pond road, ${bridge?.start ?? '?'} to ${bridge?.end ?? '?'} m.`,
      );
    }
  }
  return location;
}

// The frame.

/** Where a location's frame sits in the world. */
export interface LocationFrame {
  readonly origin: Place;
  /** The heading of `toward`: from the landing to the far shore, or along the road. */
  readonly heading: number;
}

/** The frame of a lake location: the center of the lake site, facing the far shore. */
export function lakeFrame(lakeId: LakeId): LocationFrame {
  const site = lakeSite(lakeId);
  return { origin: site.center, heading: site.heading };
}

/** The frame of Bridge Creek: the middle of the bridge span, facing along the road to the pond. */
export function bridgeFrame(middleMeters?: number): LocationFrame {
  const bridge = bridgeOf(1);
  const middle = middleMeters ?? (bridge === undefined ? 0 : (bridge.start + bridge.end) / 2);
  const pose = pointAlong(1, middle);
  return { origin: { x: pose.x, z: pose.z }, heading: pose.heading };
}

export function frameOf(data: LocationData): LocationFrame {
  return data.lakeId === null ? bridgeFrame(data.span?.middleMeters) : lakeFrame(data.lakeId);
}

/** The frame a location will have, known before its layout is loaded. */
export function frameOfSlug(slug: LocationSlug): LocationFrame {
  const lakeId = lakeOfLocation(slug);
  return lakeId === undefined ? bridgeFrame() : lakeFrame(lakeId);
}

/** The world point of a point of the frame. */
export function frameToWorld(frame: LocationFrame, across: number, toward: number): Place {
  const forward = forwardOf(frame.heading);
  // Right of the heading is (-forward.z, forward.x).
  return {
    x: frame.origin.x - forward.z * across + forward.x * toward,
    z: frame.origin.z + forward.x * across + forward.z * toward,
  };
}

/** The frame point of a world point. */
export function worldToFrame(
  frame: LocationFrame,
  x: number,
  z: number,
): { readonly across: number; readonly toward: number } {
  const forward = forwardOf(frame.heading);
  const dx = x - frame.origin.x;
  const dz = z - frame.origin.z;
  return { across: -dx * forward.z + dz * forward.x, toward: dx * forward.x + dz * forward.z };
}

/**
 * Where a placement sits inside a group at the frame's origin turned by its heading
 * (`rotation.y = heading`): the group's +Z is forward and its -X is right.
 */
export function frameLocalPosition(
  across: number,
  up: number,
  toward: number,
): readonly [number, number, number] {
  return [-across, up, toward];
}

/**
 * The turn of a placement inside the frame group (three.js `rotation.y`): a model's front is
 * +Z in its file, and `rotationY` 0 faces the landing, which is -Z in the group.
 */
export function placementLocalYaw(rotationY: number): number {
  return rotationY + Math.PI;
}

/** The heading a placement's front faces in the world. */
export function placementWorldYaw(frame: LocationFrame, rotationY: number): number {
  const yaw = frame.heading + placementLocalYaw(rotationY);
  return headingOf(Math.sin(yaw), Math.cos(yaw));
}

// Water.

/** True when a frame point lies inside a closed outline (on its boundary counts as inside). */
export function insideOutline(outline: readonly FramePoint[], across: number, toward: number) {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i, i += 1) {
    const [ai, ti] = outline[i] ?? [0, 0];
    const [aj, tj] = outline[j] ?? [0, 0];
    if (ti > toward !== tj > toward && across < ((aj - ai) * (toward - ti)) / (tj - ti) + ai) {
      inside = !inside;
    }
  }
  return inside;
}

/** Ground this little above the water still counts as wet: the player stops at the shore. */
export const SHORE_MARGIN_METERS = 0.05;

/** True for a surface the player may stand on: one that lies above the water. */
export function isDryFooting(surfaceHeight: number | undefined, waterLevel: number): boolean {
  return surfaceHeight !== undefined && surfaceHeight >= waterLevel + SHORE_MARGIN_METERS;
}

/**
 * The step of a walk that keeps the player on dry footing: the whole step, else the step along
 * x alone, else along z alone (sliding along a shore), else standing still.
 */
export function slideStep(from: Place, to: Place, dry: (x: number, z: number) => boolean): Place {
  if (dry(to.x, to.z)) return to;
  if (to.x !== from.x && dry(to.x, from.z)) return { x: to.x, z: from.z };
  if (to.z !== from.z && dry(from.x, to.z)) return { x: from.x, z: to.z };
  return from;
}

/** The search for dry footing looks this far around the player, in rings this far apart. */
const DRY_SEARCH_METERS = 40;
const DRY_RING_METERS = 0.5;
/** Points tried on a ring: about one per meter of its circumference, at least this many. */
const DRY_RING_POINTS = 12;

/**
 * Where a player who stands in the water goes: the nearest dry point around `from`, ring by
 * ring outward, or `fallback` (the approach of the fishing spot, dry by its construction) when
 * none lies within `DRY_SEARCH_METERS`. This happens when a location's ground appears under a
 * player who stood on the region's placeholder shore, which may be the location's water.
 */
export function nearestDryPoint(
  from: Place,
  dry: (x: number, z: number) => boolean,
  fallback: Place,
): Place {
  for (let radius = DRY_RING_METERS; radius <= DRY_SEARCH_METERS; radius += DRY_RING_METERS) {
    const points = Math.max(DRY_RING_POINTS, Math.ceil(2 * Math.PI * radius));
    let best: Place | undefined;
    let bestDistance = Infinity;
    for (let index = 0; index < points; index += 1) {
      const angle = (index / points) * 2 * Math.PI;
      const x = from.x + Math.sin(angle) * radius;
      const z = from.z + Math.cos(angle) * radius;
      if (!dry(x, z)) continue;
      // On one ring every point is as far; the one nearest to the fallback breaks the tie.
      const distance = Math.hypot(x - fallback.x, z - fallback.z);
      if (distance < bestDistance) {
        best = { x, z };
        bestDistance = distance;
      }
    }
    if (best !== undefined) return best;
  }
  return fallback;
}

// The angler.

/** The player steps up this much on its own (the autostep of the on foot rig). */
export const STEP_METERS = 0.35;

/** Where and how the angler stands to cast: on the ground or a deck, facing the grid. */
export interface FishingStance {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
}

/**
 * The angler's stance at a lake location: the layout's fishing spot at its height, turned to
 * the middle of the fishing grid (the core square around the frame origin).
 */
export function fishingStanceOf(data: LocationData): FishingStance | undefined {
  const spot = data.fishingSpot;
  if (spot === null) return undefined;
  const frame = frameOf(data);
  const at = frameToWorld(frame, spot.across, spot.toward);
  const toCenter = Math.hypot(at.x - frame.origin.x, at.z - frame.origin.z);
  const heading =
    toCenter < 1e-6 ? frame.heading : headingOf(frame.origin.x - at.x, frame.origin.z - at.z);
  return { x: at.x, y: spot.up, z: at.z, heading };
}

/** A rectangle a model covers on the ground, in its own frame (after its scale). */
export interface ModelFootprint {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** The corners of a placement's footprint in frame coordinates, counter clockwise. */
export function footprintCorners(
  placement: Pick<LocationPlacement, 'across' | 'toward' | 'rotationY' | 'scale'>,
  footprint: ModelFootprint,
  grow = 0,
): readonly FramePoint[] {
  const yaw = placementLocalYaw(placement.rotationY);
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  const s = placement.scale;
  const corners: (readonly [number, number])[] = [
    [footprint.minX * s - grow, footprint.minZ * s - grow],
    [footprint.maxX * s + grow, footprint.minZ * s - grow],
    [footprint.maxX * s + grow, footprint.maxZ * s + grow],
    [footprint.minX * s - grow, footprint.maxZ * s + grow],
  ];
  return corners.map(([mx, mz]) => {
    // Rotation about +Y, then the group's (-across, toward) axes.
    const gx = mx * cos + mz * sin;
    const gz = -mx * sin + mz * cos;
    return [placement.across - gx, placement.toward + gz] as const;
  });
}

/** True when a frame point lies inside a convex polygon given counter clockwise or clockwise. */
function insideConvex(corners: readonly FramePoint[], across: number, toward: number): boolean {
  let sign = 0;
  for (let i = 0; i < corners.length; i += 1) {
    const [a1, t1] = corners[i] ?? [0, 0];
    const [a2, t2] = corners[(i + 1) % corners.length] ?? [0, 0];
    const cross = (a2 - a1) * (toward - t1) - (t2 - t1) * (across - a1);
    if (Math.abs(cross) < 1e-12) continue;
    const side = Math.sign(cross);
    if (sign === 0) sign = side;
    else if (side !== sign) return false;
  }
  return true;
}

/** Steps of the walk around a footprint when looking for the approach. */
const APPROACH_STEP_METERS = 0.25;
/** The approach stands this far outside the structure, so the player is not inside its wall. */
export const APPROACH_CLEARANCE_METERS = 0.8;

/**
 * Where the player walks up to a stance it cannot step onto (a deck higher than a step, such
 * as the City River dock): the point just outside the footprint of the structure under the
 * stance that is nearest to the stance and not on the water. A stance the player can walk to
 * is its own approach. `footprints` are the structures of the location with their footprints.
 */
export function fishingApproach(
  data: LocationData,
  footprints: readonly {
    readonly placement: LocationPlacement;
    readonly footprint: ModelFootprint;
  }[],
): FramePoint | undefined {
  const spot = data.fishingSpot;
  if (spot === null) return undefined;
  if (spot.up <= STEP_METERS) return [spot.across, spot.toward];
  const under = footprints.find(({ placement, footprint }) =>
    insideConvex(footprintCorners(placement, footprint), spot.across, spot.toward),
  );
  if (under === undefined) return [spot.across, spot.toward];
  const ring = footprintCorners(under.placement, under.footprint, APPROACH_CLEARANCE_METERS);
  let best: FramePoint | undefined;
  let bestDistance = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const [a1, t1] = ring[i] ?? [0, 0];
    const [a2, t2] = ring[(i + 1) % ring.length] ?? [0, 0];
    const length = Math.hypot(a2 - a1, t2 - t1);
    const steps = Math.max(1, Math.ceil(length / APPROACH_STEP_METERS));
    for (let step = 0; step < steps; step += 1) {
      const share = step / steps;
      const across = a1 + (a2 - a1) * share;
      const toward = t1 + (t2 - t1) * share;
      if (insideOutline(data.water.outline, across, toward)) continue;
      const distance = Math.hypot(across - spot.across, toward - spot.toward);
      if (distance < bestDistance) {
        best = [across, toward];
        bestDistance = distance;
      }
    }
  }
  return best ?? [spot.across, spot.toward];
}

// Seams with the region.

/** A disc of the ground the region gives to a location: its terrain does not draw there. */
export interface GroundDisc {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/** The disc a location covers: its frame origin and the area radius of the lake sites. */
export function locationDisc(frame: LocationFrame): GroundDisc {
  return { x: frame.origin.x, z: frame.origin.z, radius: LAKE_AREA_RADIUS_METERS };
}

/** True inside a ground disc. */
export function insideDisc(disc: GroundDisc, x: number, z: number): boolean {
  return Math.hypot(x - disc.x, z - disc.z) < disc.radius;
}
