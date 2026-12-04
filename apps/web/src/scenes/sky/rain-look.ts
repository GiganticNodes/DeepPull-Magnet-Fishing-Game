import type { RainDetail } from '../../state/settings-store.ts';
import type { Quality } from '../../systems/quality.ts';

/**
 * How the rain looks (PRD 5.3), as pure rules for `Rain.tsx`, `rain-streaks.ts`, and
 * `RainSplashes.tsx`. The approach is the one open-world games have used since the early 2000s:
 * the rain is a mood more than a curtain. Thin, short, faint streaks fall in a volume that moves
 * with the camera, start a little in front of it and fade out within a few meters; the sky,
 * the light, and the fog turn grey and close in; the ground darkens and shines; and small
 * splashes and rings show where the drops land. The harder it rains (`rain-intensity.ts`), the
 * more of everything, but the streaks never hide the world.
 */

/** Streaks the mesh holds per quality preset: a heavy rain draws all of them. */
export const STREAK_CAPACITY: Readonly<Record<Quality, number>> = {
  low: 1_600,
  medium: 3_600,
  high: 6_000,
};

/** Splashes alive on the ground near the camera at most. */
export const SPLASH_CAPACITY = 48;

/** Share of the streaks and splashes the "Reduced" rain detail keeps. */
export const REDUCED_RAIN_SHARE = 0.4;

/** Streaks fade out by this distance from the camera, in meters: the half size of the volume. */
export const STREAK_REACH_METERS = 16;

/**
 * Distances of the streaks' fade, in meters: they fade in between the first two (no bars at the
 * lens) and out between the last two.
 */
export const STREAK_FADE: readonly [number, number, number, number] = [1.4, 4, 9, 16];

/** The volume's center sits this share of `STREAK_REACH_METERS` ahead of the camera. */
export const VOLUME_LEAD = 0.5;

/** A streak is never drawn longer than this, in meters, however fast the camera moves. */
export const STREAK_MAX_METERS = 0.9;

/** Share of the camera's own velocity that slants the streaks (driving into the rain). */
export const CAMERA_SLANT_SHARE = 0.65;

/** What the streaks, the splashes, and the ripples do at a strength of rain. */
export interface RainParams {
  /** Streaks drawn, at most the capacity of the preset. */
  count: number;
  /** Peak opacity of a streak, before its fades. */
  alpha: number;
  /** Speed of the drops, in meters per second, straight down. */
  fallSpeed: number;
  /** Seconds of motion a streak shows: its length is the speed times this. */
  exposure: number;
  /** Width of a streak in pixels on a screen 1080 pixels high. */
  widthPx: number;
  /** Wind on the drops, in meters per second (from the west, a little from the south). */
  windX: number;
  windZ: number;
  /** New splashes per second near the camera. */
  splashRate: number;
  /** Share of the full amount of ripples on the water, 0 to 1. */
  rippleShare: number;
}

export function createRainParams(): RainParams {
  return {
    count: 0,
    alpha: 0,
    fallSpeed: 0,
    exposure: 0,
    widthPx: 0,
    windX: 0,
    windZ: 0,
    splashRate: 0,
    rippleShare: 0,
  };
}

/**
 * The rain at `strength` (0 to 1) on a quality preset and with the player's rain detail,
 * written into `out`. A drizzle draws few faint, slow, short streaks; a heavy rain more, a
 * little brighter, faster, and longer. Nothing falls at strength 0.
 */
export function rainParams(
  strength: number,
  quality: Quality,
  detail: RainDetail,
  out: RainParams,
): RainParams {
  const s = Math.min(1, Math.max(0, strength));
  const share = detail === 'reduced' ? REDUCED_RAIN_SHARE : 1;
  // The count grows faster than the strength: a drizzle is sparse, a downpour dense.
  out.count = s <= 0 ? 0 : Math.round(STREAK_CAPACITY[quality] * s ** 1.3 * share);
  out.alpha = s <= 0 ? 0 : 0.07 + 0.17 * s;
  out.fallSpeed = 5 + 4.5 * s;
  out.exposure = 0.028 + 0.016 * s;
  out.widthPx = 1.1 + 0.6 * s;
  out.windX = 0.6 + 1.6 * s;
  out.windZ = 0.25 + 0.5 * s;
  out.splashRate = s <= 0 ? 0 : (6 + 54 * s) * share;
  out.rippleShare = s <= 0 ? 0 : 0.25 + 0.75 * s;
  return out;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/**
 * The center of the streak volume, written into `out`: `VOLUME_LEAD` of the reach ahead of the
 * camera along its view on the ground plane, so few streaks are spent behind it. The volume is
 * a cube of twice the reach: every point within the reach and within 60 degrees of the view
 * lies inside it, so a drop that wraps around its edges never pops up where it shows.
 */
export function volumeCenter(
  camera: Readonly<Vec3Like>,
  forwardX: number,
  forwardZ: number,
  out: Vec3Like,
): Vec3Like {
  const length = Math.hypot(forwardX, forwardZ);
  const lead = VOLUME_LEAD * STREAK_REACH_METERS;
  out.x = camera.x + (length > 1e-6 ? (forwardX / length) * lead : 0);
  out.y = camera.y;
  out.z = camera.z + (length > 1e-6 ? (forwardZ / length) * lead : 0);
  return out;
}

/**
 * The streak of a drop as the camera sees it, written into `out`: the motion of the drop
 * relative to the camera over the exposure, in meters. Driving forward slants the streaks
 * toward the camera; the length never passes `STREAK_MAX_METERS`.
 */
export function streakVector(
  params: Readonly<RainParams>,
  cameraVelocity: Readonly<Vec3Like>,
  out: Vec3Like,
): Vec3Like {
  const x = params.windX - cameraVelocity.x * CAMERA_SLANT_SHARE;
  const y = -params.fallSpeed - cameraVelocity.y * CAMERA_SLANT_SHARE;
  const z = params.windZ - cameraVelocity.z * CAMERA_SLANT_SHARE;
  let scale = params.exposure;
  const length = Math.hypot(x, y, z) * scale;
  if (length > STREAK_MAX_METERS) scale *= STREAK_MAX_METERS / length;
  out.x = x * scale;
  out.y = y * scale;
  out.z = z * scale;
  return out;
}

/** Where a vehicle's cabin keeps the rain out: its base center, heading, and size. */
export interface CabinBox {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Half the width, the height above the base, and half the length; all 0 for no cabin. */
  halfWidth: number;
  height: number;
  halfLength: number;
}

/** A little room around the body, so no streak shows through a window or the windscreen. */
const CABIN_MARGIN_METERS = 0.15;

/** The cabin of a vehicle of the given outer size standing at a pose, written into `out`. */
export function cabinBox(
  pose: Readonly<{ x: number; y: number; z: number; heading: number }>,
  size: Readonly<{ width: number; height: number; length: number }> | undefined,
  out: CabinBox,
): CabinBox {
  out.x = pose.x;
  out.y = pose.y;
  out.z = pose.z;
  out.heading = pose.heading;
  out.halfWidth = size === undefined ? 0 : size.width / 2 + CABIN_MARGIN_METERS;
  out.height = size === undefined ? 0 : size.height + CABIN_MARGIN_METERS;
  out.halfLength = size === undefined ? 0 : size.length / 2 + CABIN_MARGIN_METERS;
  return out;
}

/** True when a point lies in the cabin: the same test the streak shader makes. */
export function insideCabin(box: Readonly<CabinBox>, x: number, y: number, z: number): boolean {
  const dx = x - box.x;
  const dz = z - box.z;
  const fx = Math.sin(box.heading);
  const fz = Math.cos(box.heading);
  const along = dx * fx + dz * fz;
  const across = dx * fz - dz * fx;
  const up = y - box.y;
  return (
    Math.abs(across) < box.halfWidth &&
    Math.abs(along) < box.halfLength &&
    up > -0.2 &&
    up < box.height
  );
}

/** Splashes land between these distances from the focus, in meters. */
export const SPLASH_NEAR_METERS = 1.2;
export const SPLASH_FAR_METERS = 9;
/** Seconds a splash lives. */
export const SPLASH_SECONDS = 0.32;

/**
 * Where a splash lands around the focus (the player, or the vehicle), from two uniform numbers
 * in [0, 1), written into `out` (its `y` is left alone): spread evenly over the ground of a half
 * ring in front of the camera's view, where they can be seen.
 */
export function splashSpot(
  u: number,
  v: number,
  focusX: number,
  focusZ: number,
  forwardX: number,
  forwardZ: number,
  out: Vec3Like,
): Vec3Like {
  const near2 = SPLASH_NEAR_METERS * SPLASH_NEAR_METERS;
  const far2 = SPLASH_FAR_METERS * SPLASH_FAR_METERS;
  // Even over the area of the ring: the radius goes with the square root.
  const radius = Math.sqrt(near2 + (far2 - near2) * v);
  const facing = Math.atan2(forwardX, forwardZ);
  const angle = facing + (u - 0.5) * Math.PI * 1.2;
  out.x = focusX + Math.sin(angle) * radius;
  out.z = focusZ + Math.cos(angle) * radius;
  return out;
}

/** A color 0 to 1 in sRGB to linear light. */
export function srgbToLinearChannel(value: number): number {
  const c = Math.min(1, Math.max(0, value));
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * The color of the streaks in linear light, written into `out`: the grey of the rain's sky, a
 * little lighter and cooler, so they read as water against the land but never as white bars.
 * At night the sky is dark and they are a faint blue-grey, as if caught by the lamps.
 */
export function streakColor(
  fog: Readonly<[number, number, number]>,
  out: [number, number, number],
): [number, number, number] {
  out[0] = srgbToLinearChannel(fog[0] * 1.12 + 0.09);
  out[1] = srgbToLinearChannel(fog[1] * 1.14 + 0.1);
  out[2] = srgbToLinearChannel(fog[2] * 1.18 + 0.13);
  return out;
}
