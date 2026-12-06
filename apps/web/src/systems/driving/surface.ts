import { groundKindAt, type GroundKind } from '../terrain/ground-kind.ts';
import { valueNoise } from '../terrain/noise.ts';
import { SURFACE_GRIP, type Surface, type SurfaceGrip } from './powertrain.ts';
import { wheelPlacements, type VehicleShape } from './vehicle-specs.ts';

/**
 * The ground under a vehicle, from the ground the world draws (`groundKindAt`: the road ribbons
 * with their shoulders and verges, Town's square and paths, the fuel station's slab, the lots'
 * paving, and the region's ground), read under each wheel. Asphalt roads and the lots' concrete
 * driveways are asphalt; the square, the forecourts, the paths, and the bridge planks paving; an
 * asphalt road's gravel shoulder, a narrow track's dirt ruts, a farmyard, and a lake area's own
 * ground gravel; everything else (fields, hills, Town's lawns, a track's verge) grass. Pure and
 * cheap enough for every wheel in every physics step.
 */

/** How a vehicle feels each kind of ground. */
export const GROUND_SURFACES: Readonly<Record<GroundKind, Surface>> = {
  asphalt: 'asphalt',
  driveway: 'asphalt',
  paving: 'paving',
  path: 'paving',
  deck: 'paving',
  shoulder: 'gravel',
  track: 'gravel',
  earth: 'gravel',
  lake: 'gravel',
  verge: 'grass',
  field: 'grass',
};

/** The kind of ground at a point of the region. */
export function surfaceAt(x: number, z: number): Surface {
  return GROUND_SURFACES[groundKindAt(x, z)];
}

/** What the ground at a point does to a vehicle (`SURFACE_GRIP`). */
export function surfaceGripAt(x: number, z: number): SurfaceGrip {
  return SURFACE_GRIP[surfaceAt(x, z)];
}

/** Firmer and softer patches of a field or a track, about this many meters across. */
const PATCH_METERS = 45;
/** How far a patch moves the rolling and the roughness of its ground, as a share up or down. */
const PATCH_SWING = 0.25;
/** Bumps and ruts, about this many meters apart. */
const BUMP_METERS = 5;
/** How far the bumps move the roughness, as a share up or down. */
const BUMP_SWING = 0.5;
/** Noise seeds of the patches and the bumps (any fixed numbers). */
const PATCH_SEED = 7_301;
const BUMP_SEED = 7_303;

/** Writable `SurfaceGrip`: the scratch value of `groundGripAt`. */
type GroundGrip = { -readonly [K in keyof SurfaceGrip]: SurfaceGrip[K] };
const GROUND: GroundGrip = { ...SURFACE_GRIP.grass };

/**
 * What the ground at a point does to a vehicle, with its patches: off the asphalt, firmer and
 * softer ground roll and soak up the motion a little less or more than `SURFACE_GRIP` says, so a
 * vehicle crossing a field settles at a pace that wanders with the ground. Asphalt is the same
 * everywhere. The result is a shared scratch value for the physics step (no allocation): read
 * it at once, never keep it.
 */
export function groundGripAt(x: number, z: number): SurfaceGrip {
  return withPatches(surfaceGripAt(x, z), x, z);
}

/** A ground's grip with the patch at a point (`groundGripAt`), in the same scratch value. */
export function withPatches(base: SurfaceGrip, x: number, z: number): SurfaceGrip {
  if (base.roughness <= 0) return base;
  const patch =
    1 + PATCH_SWING * (2 * valueNoise(x / PATCH_METERS, z / PATCH_METERS, PATCH_SEED) - 1);
  GROUND.rolling = base.rolling * patch;
  GROUND.roughness = base.roughness * patch;
  GROUND.traction = base.traction;
  GROUND.slip = base.slip;
  return GROUND;
}

/**
 * The bumps under a vehicle at a point, a factor on its ground's roughness around 1 (from
 * `1 - BUMP_SWING` to `1 + BUMP_SWING`): smooth value noise every few meters, so the pull and
 * the needle tremble a little over rough ground. Asphalt has no roughness for it to scale.
 */
export function bumpsAt(x: number, z: number): number {
  return 1 + BUMP_SWING * (2 * valueNoise(x / BUMP_METERS, z / BUMP_METERS, BUMP_SEED) - 1);
}

/** Writable `SurfaceGrip`: the scratch value of `groundUnderWheels`. */
const UNDER: GroundGrip = { ...SURFACE_GRIP.asphalt };

/**
 * What the ground under a vehicle's wheels does to it: the mean of the ground with its patches
 * (`groundGripAt`) under each wheel, so a vehicle with two wheels on the verge rolls and grips
 * between the road and the grass. The result is a shared scratch value for the physics step (no
 * allocation): read it at once, never keep it.
 *
 * @param x The vehicle's position (its base center), meters.
 * @param heading The way its nose points (`forwardOf`).
 */
export function groundUnderWheels(
  shape: VehicleShape,
  x: number,
  z: number,
  heading: number,
): SurfaceGrip {
  const wheels = wheelPlacements(shape);
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  let rolling = 0;
  let roughness = 0;
  let traction = 0;
  let slip = 0;
  for (const wheel of wheels) {
    // A wheel's +X is the vehicle's left, its +Z the nose (`localToWorld` of Town's layout).
    const grip = groundGripAt(x + wheel.x * cos + wheel.z * sin, z - wheel.x * sin + wheel.z * cos);
    rolling += grip.rolling;
    roughness += grip.roughness;
    traction += grip.traction;
    slip += grip.slip;
  }
  const count = Math.max(1, wheels.length);
  UNDER.rolling = rolling / count;
  UNDER.roughness = roughness / count;
  UNDER.traction = traction / count;
  UNDER.slip = slip / count;
  return UNDER;
}
