import { shadowLevelFor } from '../../assets/shadow-proxy.ts';
import type { QualityPreset } from '../quality.ts';
import type { LotModelClass } from './roadside-lots.ts';

/**
 * How far the models of the roadside lots are drawn, and at which level of detail (ADR 0003,
 * PRD 19 frame budget): a building shows its finest level close by, its middle level within the
 * sun's shadow range, and its coarsest level up to the edge of the loaded land; cars, fences,
 * bushes, and other small props vanish well before that. Distances follow the quality preset.
 * Copies outside the camera's view are left out, except those close enough to cast a shadow into
 * it. Pure: the scene sorts each copy into the batch of its level
 * (`scenes/world/RoadsideLots.tsx`).
 */

/** The far end of each level as a share of the preset's distances, per class. */
function boundsOf(kind: LotModelClass, preset: QualityPreset): readonly number[] {
  const [first, second] = preset.lodDistances;
  switch (kind) {
    case 'building':
      return [first * 0.3, first * 0.9, preset.loadRadius];
    case 'vehicle':
      return [first * 0.16, first * 0.8, second * 0.7];
    case 'tree':
      return [first * 0.5, preset.loadRadius];
    case 'prop':
      return [first * 0.15, first * 1.2];
  }
}

/**
 * The distance up to which each level of a model is drawn, for a model with `levels` levels:
 * the coarsest level it has reaches as far as the class is drawn at all.
 */
export function lotLevelBounds(
  kind: LotModelClass,
  preset: QualityPreset,
  levels: number,
): number[] {
  const all = boundsOf(kind, preset);
  const count = Math.max(1, Math.min(levels, all.length));
  const bounds = all.slice(0, count);
  bounds[count - 1] = all[all.length - 1] ?? 0;
  return bounds;
}

/** The level a copy at `distance` draws, or -1 when it is too far to be drawn. */
export function lotLevelAt(distance: number, bounds: readonly number[]): number {
  return bounds.findIndex((bound) => distance < bound);
}

/** True when the copies of a level cast shadows: the finest level, and buildings' and trees' next. */
export function lotLevelCasts(kind: LotModelClass, level: number): boolean {
  return level === 0 || (level === 1 && (kind === 'building' || kind === 'tree'));
}

/**
 * The level whose mesh casts the shadow of a copy drawn at `level`, `distance` meters from the
 * camera, for a model of `levels` levels, or -1 when it casts none: its level casts no shadows
 * (`lotLevelCasts`), or it stands beyond `castDistance`, the reach of the sun's shadow map
 * (`shadowCastDistance`). Like a placed model (`assets/shadow-proxy.ts`), a copy within
 * `OWN_SHADOW_METERS` casts the shadow of the level it shows, and a farther one the next coarser
 * level it has.
 */
export function lotShadowLevel(
  kind: LotModelClass,
  level: number,
  levels: number,
  distance: number,
  castDistance: number,
): number {
  if (level < 0 || !lotLevelCasts(kind, level) || distance > castDistance) return -1;
  const coarser = shadowLevelFor(level, levels, distance);
  return coarser < 0 ? level : coarser;
}

/** The batches are refilled after the camera has moved this far. */
export const LOT_REFRESH_METERS = 4;

/** The batches are refilled after the camera has turned this far (radians). */
export const LOT_REFRESH_RADIANS = 0.14;

/** Copies this close to the camera are drawn whichever way it looks: their shadows reach the view. */
export const LOT_NEAR_METERS = 20;

/**
 * How far past the edge of the view a copy is still drawn (radians): wider than a refill's turn,
 * so a copy never appears late at the edge of the screen.
 */
export const LOT_VIEW_MARGIN_RADIANS = 0.35;

/**
 * The view of the camera on the ground plane: where it stands, the unit direction it looks
 * along, and half the horizontal angle it sees. A camera looking straight down has no direction
 * (`dirX` and `dirZ` both 0) and sees every copy around it.
 */
export interface LotView {
  readonly x: number;
  readonly z: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly halfAngle: number;
}

/**
 * The view of a camera at (`x`, `z`) looking along (`forwardX`, `forwardZ`) with a vertical
 * field of view of `fovDegrees` on a screen `aspect` times as wide as it is high.
 */
export function lotViewOf(
  x: number,
  z: number,
  forwardX: number,
  forwardZ: number,
  fovDegrees: number,
  aspect: number,
): LotView {
  const length = Math.hypot(forwardX, forwardZ);
  const half = Math.atan(Math.tan((fovDegrees * Math.PI) / 360) * Math.max(aspect, 1e-3));
  if (length < 0.2) return { x, z, dirX: 0, dirZ: 0, halfAngle: Math.PI };
  return { x, z, dirX: forwardX / length, dirZ: forwardZ / length, halfAngle: half };
}

/** True when a copy at (`x`, `z`) reaching `radius` meters from its center should be drawn. */
export function lotInView(view: LotView, x: number, z: number, radius: number): boolean {
  const dx = x - view.x;
  const dz = z - view.z;
  const distance = Math.hypot(dx, dz);
  if (distance <= LOT_NEAR_METERS + radius) return true;
  if (view.dirX === 0 && view.dirZ === 0) return true;
  const cos = (dx * view.dirX + dz * view.dirZ) / distance;
  const angle = Math.acos(Math.min(1, Math.max(-1, cos)));
  const spread = Math.asin(Math.min(1, radius / distance));
  return angle - spread <= view.halfAngle + LOT_VIEW_MARGIN_RADIANS;
}

/** The angle between the directions of two views (radians), or π when only one has one. */
export function lotViewTurn(a: LotView, b: LotView): number {
  const aFlat = a.dirX === 0 && a.dirZ === 0;
  const bFlat = b.dirX === 0 && b.dirZ === 0;
  if (aFlat && bFlat) return 0;
  if (aFlat || bFlat) return Math.PI;
  return Math.acos(Math.min(1, Math.max(-1, a.dirX * b.dirX + a.dirZ * b.dirZ)));
}
