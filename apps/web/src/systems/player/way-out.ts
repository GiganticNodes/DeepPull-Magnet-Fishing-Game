import type { FramePoint } from '../locations/location-data.ts';
import { forwardOf, type Place } from '../world-layout.ts';

/**
 * The last resort out of the water (bug 58, presentation only): a swimmer or a wader who keeps
 * pushing against a shore it can neither walk up nor climb gets a short hint toward the nearest
 * way out. The shore of every location has one at least every 15 m
 * (`shore-exits.test.ts`); the rig finds them with its water probe (`way-out-step.ts`). Pure.
 */

/** Pushing without getting anywhere this long brings the hint up, in seconds. */
export const STUCK_SECONDS = 3;
/** Getting this far from where the push started counts as getting somewhere, in meters. */
export const STUCK_PROGRESS_METERS = 0.6;
/** The shore is looked at every this many meters for a way out. */
export const EXIT_SPACING_METERS = 2;
/** A way out this close to where the player is stuck is the spot itself: no hint, in meters. */
export const EXIT_HERE_METERS = 1.5;

/** A point of the shore, in the location's frame, with the way onto the land. */
export interface ShoreSample {
  readonly across: number;
  readonly toward: number;
  /** The unit normal out of the water, in the frame. */
  readonly outAcross: number;
  readonly outToward: number;
}

/**
 * Points every `spacing` meters along a water outline (frame points, either winding), with the
 * normal out of the water; points `rim` meters or more from the frame's origin are left out
 * (where a river or a creek runs out of the location, there is no shore).
 */
export function shoreSamples(
  outline: readonly FramePoint[],
  spacing: number,
  rim: number,
): ShoreSample[] {
  // Counter-clockwise outlines have the land on the right of each edge.
  let area = 0;
  for (let index = 0; index < outline.length; index += 1) {
    const [ax, az] = outline[index] ?? [0, 0];
    const [bx, bz] = outline[(index + 1) % outline.length] ?? [0, 0];
    area += ax * bz - bx * az;
  }
  const side = area > 0 ? 1 : -1;
  const samples: ShoreSample[] = [];
  let along = 0;
  let next = 0;
  for (let index = 0; index < outline.length; index += 1) {
    const [ax, az] = outline[index] ?? [0, 0];
    const [bx, bz] = outline[(index + 1) % outline.length] ?? [0, 0];
    const dx = bx - ax;
    const dz = bz - az;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    while (next <= along + length) {
      const share = (next - along) / length;
      const across = ax + dx * share;
      const toward = az + dz * share;
      if (Math.hypot(across, toward) < rim) {
        samples.push({
          across,
          toward,
          outAcross: (side * dz) / length,
          outToward: (-side * dx) / length,
        });
      }
      next += spacing;
    }
    along += length;
  }
  return samples;
}

/**
 * Watches a player in the water for being stuck: pushing (`pushing`) without getting
 * `STUCK_PROGRESS_METERS` anywhere for `STUCK_SECONDS`, with no ledge to climb in front.
 */
export class StuckWatch {
  private anchorX = Number.NaN;
  private anchorZ = Number.NaN;
  private seconds = 0;

  /**
   * One step at `(x, z)`. Returns true once each time the player has been stuck long enough
   * (the hint is due); the watch then starts over.
   *
   * @param inWater In water too deep to walk out of freely (wading, deep, swimming).
   * @param canClimb A ledge in front can be climbed: the prompt shows the way already.
   */
  note(
    x: number,
    z: number,
    pushing: boolean,
    inWater: boolean,
    canClimb: boolean,
    dt: number,
  ): boolean {
    if (!inWater || canClimb || !pushing) {
      this.reset();
      return false;
    }
    if (
      Number.isNaN(this.anchorX) ||
      Math.hypot(x - this.anchorX, z - this.anchorZ) >= STUCK_PROGRESS_METERS
    ) {
      this.anchorX = x;
      this.anchorZ = z;
      this.seconds = 0;
      return false;
    }
    this.seconds += Math.max(0, dt);
    if (this.seconds < STUCK_SECONDS) return false;
    this.seconds = 0;
    return true;
  }

  /** Forgets the push. */
  reset(): void {
    this.anchorX = Number.NaN;
    this.anchorZ = Number.NaN;
    this.seconds = 0;
  }
}

/**
 * The way out nearest to `(x, z)` and farther than `EXIT_HERE_METERS` (the player is stuck
 * where it is, so a way out right there was not one), with its distance; undefined without any.
 */
export function nearestExit(
  exits: readonly Place[],
  x: number,
  z: number,
): { readonly at: Place; readonly distance: number } | undefined {
  let best: { at: Place; distance: number } | undefined;
  for (const at of exits) {
    const distance = Math.hypot(at.x - x, at.z - z);
    if (distance <= EXIT_HERE_METERS) continue;
    if (best === undefined || distance < best.distance) best = { at, distance };
  }
  return best;
}

/** Where a point lies seen along `yaw` (the camera's heading): ahead, behind, left, or right. */
export function sideOf(dx: number, dz: number, yaw: number): 'ahead' | 'behind' | 'left' | 'right' {
  const forward = forwardOf(yaw);
  // Right of a heading is (-forward.z, forward.x), as the walk steers (`on-foot.ts` rightOf).
  const ahead = dx * forward.x + dz * forward.z;
  const right = dx * -forward.z + dz * forward.x;
  if (Math.abs(ahead) >= Math.abs(right)) return ahead >= 0 ? 'ahead' : 'behind';
  return right >= 0 ? 'right' : 'left';
}

/** The hint toward a way out `distance` meters away on `side` of the view. */
export function wayOutText(side: ReturnType<typeof sideOf>, distance: number): string {
  const meters = Math.max(1, Math.round(distance));
  const where =
    side === 'ahead' ? 'ahead of you' : side === 'behind' ? 'behind you' : `to your ${side}`;
  return `Too steep to get out here. There is a way out ${String(meters)} m ${where}.`;
}
