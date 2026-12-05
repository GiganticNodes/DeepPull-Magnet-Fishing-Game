import { levelForDistance, levelSwitches } from '../../assets/model-levels.ts';
import type { QualityPreset } from '../quality.ts';
import { LOT_REFRESH_METERS } from './lot-levels.ts';

/**
 * How the buildings go over to their impostors with distance (ADR 0003, PRD 19 frame budget):
 * Town's buildings, the houses and garages of the roadside lots, and the lake landmarks show
 * their real model near the camera (its finest level, then its coarser levels), and far away a
 * picture baked from that model (`scenes/world/impostor/`, the building views of the asset
 * pipeline), one camera-facing quad per copy, lit by the live sun, sky, and fog.
 *
 * Between the two there is a crossfade, not a switch: over `buildingCrossfade` the model's level
 * leaves pixels through a screen door that the impostor fills through the complementary door
 * (`fade-band.ts`, `impostor-material.ts`), so every pixel is drawn by exactly one of them and
 * nothing pops. The fade is computed on the graphics card per frame from each copy's distance on
 * the ground, so it is continuous and has nothing to flicker. The processor only sorts copies
 * into batches every few meters (`LOT_REFRESH_METERS`); for that the near and far batches
 * overlap by `BUILDING_HOLD_MARGIN` past each end of the crossfade, so a copy is in both batches
 * before its fade starts and stays in both until its fade has ended, wherever the camera moved
 * between two refills. That overlap is the hysteresis of the switch. Pure.
 */

/** The crossfade begins at this many times the preset's first LOD distance... */
export const BUILDING_FADE_FROM_SHARE = 2.4;
/** ...and ends here. Medium: 120 to 150 m, low: 72 to 90 m, high: 192 to 240 m. */
export const BUILDING_FADE_TO_SHARE = 3;

/**
 * How far past each end of the crossfade the near and far batches hold their copies: one refill
 * of the camera's way, and a meter more.
 */
export const BUILDING_HOLD_MARGIN = LOT_REFRESH_METERS + 1;

/** Where the model gives way to its impostor on a preset, in meters on the ground. */
export interface BuildingCrossfade {
  readonly from: number;
  readonly to: number;
  readonly width: number;
}

/**
 * The crossfade of a preset. It begins past the first LOD distance, so the coarser levels carry
 * the middle distance, and where a 128 texel view of a house (7 to 10 texels per meter) is as
 * sharp as the screen at 1080 pixels high; it ends about where the fog begins (low 90 m,
 * medium 150 m against 140, high 240 m against 220), which softens what little the two differ.
 */
export function buildingCrossfade(preset: QualityPreset): BuildingCrossfade {
  const [first] = preset.lodDistances;
  const from = first * BUILDING_FADE_FROM_SHARE;
  const to = first * BUILDING_FADE_TO_SHARE;
  return { from, to, width: to - from };
}

/** The near batches hold their copies up to here: past the crossfade by the margin. */
export function buildingNearReach(preset: QualityPreset): number {
  return buildingCrossfade(preset).to + BUILDING_HOLD_MARGIN;
}

/** The impostor batches hold their copies from here: before the crossfade by the margin. */
export function buildingFarFrom(preset: QualityPreset): number {
  return buildingCrossfade(preset).from - BUILDING_HOLD_MARGIN;
}

/**
 * The impostor batches hold their copies up to here: a copy is drawn while any of it reaches
 * into the loaded land (`reach`, its footprint from its origin). The fog ends at the load
 * radius, so nothing farther can be seen.
 */
export function buildingFarReach(preset: QualityPreset, reach: number): number {
  return preset.loadRadius + reach;
}

/** True when a copy at `distance` on the ground belongs in its model's near batches. */
export function holdsNear(preset: QualityPreset, distance: number): boolean {
  return distance < buildingNearReach(preset);
}

/** True when a copy at `distance` on the ground belongs in its model's impostor batch. */
export function holdsFar(preset: QualityPreset, distance: number, reach: number): boolean {
  return distance >= buildingFarFrom(preset) && distance < buildingFarReach(preset, reach);
}

/**
 * The share of a copy's pixels the impostor draws at `distance`: 0 before the crossfade, 1
 * after, linear between. The model draws the rest (`impostorFade` in `impostor-views.ts`, the
 * same function the shaders evaluate).
 */
export function buildingFade(preset: QualityPreset, distance: number): number {
  const { from, width } = buildingCrossfade(preset);
  return Math.min(1, Math.max(0, (distance - from) / width));
}

/**
 * The level bounds of a building with an impostor (`lotLevelBounds`): its coarsest level stops at
 * the near reach instead of the load radius. Without an impostor the bounds stay as they are.
 */
export function nearLevelBounds(
  bounds: readonly number[],
  preset: QualityPreset,
  impostor: boolean,
): number[] {
  if (!impostor || bounds.length === 0) return [...bounds];
  const reach = buildingNearReach(preset);
  return bounds.map((bound, index) =>
    index === bounds.length - 1 ? Math.min(bound, reach) : bound,
  );
}

/**
 * The level a single placed model (Town's buildings, `ModelSlot`) shows at `distance` from the
 * camera (3D, as `ModelSlot` measures it), for a model of bounding `radius` with `levels`
 * levels, without the switch's own hysteresis.
 */
export function placedLevelAt(
  preset: QualityPreset,
  radius: number,
  levels: number,
  distance: number,
): number {
  return levelForDistance(distance, levelSwitches(radius, preset.lodDistances), levels);
}

/**
 * Town's placed model of a building stays this far into the crossfade, over the far batches'
 * same level: the two draw the same triangles there, so a frame in which the two sides measure
 * from slightly different camera positions shows both, never neither.
 */
export const PLACED_OVERLAP_METERS = 1;

/**
 * True when Town's placed model of a building stands aside for the far drawing: just past where
 * the crossfade begins (on the ground). From there the far batches draw the same level through
 * the screen door, so the hand over shows nothing; `ready` is false until the impostor and the
 * far batches of the model exist, and until then the placed model stays.
 */
export function placedModelYields(
  preset: QualityPreset,
  distance: number,
  ready: boolean,
): boolean {
  return ready && distance >= buildingCrossfade(preset).from + PLACED_OVERLAP_METERS;
}
