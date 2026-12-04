/**
 * Which of the many solid props of the open world have a collider now (ADR 0003: keep physics
 * cheap). Thousands of trees and rocks stand on the loaded terrain, but only those around the
 * player on foot and around the vehicle can be met, so only those get a collider: within a
 * reach of each, longer ahead of a fast vehicle, and kept a little longer than they are made
 * (hysteresis), so a prop at the edge is not made and freed every frame. Pure; the scene layer
 * asks `ReachGate` when to look again and `withinReach` for each prop.
 */

/** A place around which props collide, and how far. */
export interface Focus {
  readonly x: number;
  readonly z: number;
  readonly reach: number;
}

/** Around the player on foot, in meters. */
export const PLAYER_REACH = 24;
/** Around the vehicle at rest, in meters, plus this many seconds of its speed. */
export const VEHICLE_REACH = 32;
export const VEHICLE_LOOKAHEAD_SECONDS = 1.6;
/** A collider stays until its prop is this much farther than the reach. */
export const KEEP_MARGIN = 12;
/** The props are looked at again once a focus has moved this far, in meters. */
export const REFRESH_METERS = 3;
/** Or after this long, in seconds, whatever moved. */
export const REFRESH_SECONDS = 1.5;

export interface FocusInput {
  readonly player: { readonly onFoot: boolean; readonly x: number; readonly z: number };
  readonly vehicle: {
    readonly present: boolean;
    readonly x: number;
    readonly z: number;
    readonly speed: number;
  };
}

/** The places around which props collide now: the player on foot, and the vehicle. */
export function solidFocuses(input: FocusInput): Focus[] {
  const focuses: Focus[] = [];
  const { player, vehicle } = input;
  if (player.onFoot && Number.isFinite(player.x) && Number.isFinite(player.z)) {
    focuses.push({ x: player.x, z: player.z, reach: PLAYER_REACH });
  }
  if (vehicle.present && Number.isFinite(vehicle.x) && Number.isFinite(vehicle.z)) {
    focuses.push({
      x: vehicle.x,
      z: vehicle.z,
      reach: VEHICLE_REACH + Math.abs(vehicle.speed) * VEHICLE_LOOKAHEAD_SECONDS,
    });
  }
  return focuses;
}

/** True when a point lies within the reach of any focus, grown by `margin`. */
export function withinReach(focuses: readonly Focus[], x: number, z: number, margin = 0): boolean {
  for (const focus of focuses) {
    const reach = focus.reach + margin;
    const dx = x - focus.x;
    const dz = z - focus.z;
    if (dx * dx + dz * dz <= reach * reach) return true;
  }
  return false;
}

/** The farthest any focus reaches, grown by the keep margin: for skipping whole chunks. */
export function farthestReach(focuses: readonly Focus[]): number {
  let farthest = 0;
  for (const focus of focuses) farthest = Math.max(farthest, focus.reach);
  return farthest + KEEP_MARGIN;
}

/** Tells when the props around the focuses should be looked at again. */
export class ReachGate {
  private last: readonly Focus[] = [];
  private lastVersion = Number.NaN;
  private lastTime = -Infinity;

  /** True when the focuses moved, appeared, or left, the source changed, or time passed. */
  due(focuses: readonly Focus[], version: number, now: number): boolean {
    const moved =
      focuses.length !== this.last.length ||
      focuses.some((focus, index) => {
        const before = this.last[index];
        return (
          before === undefined ||
          Math.hypot(focus.x - before.x, focus.z - before.z) > REFRESH_METERS ||
          Math.abs(focus.reach - before.reach) > REFRESH_METERS
        );
      });
    if (!moved && version === this.lastVersion && now - this.lastTime < REFRESH_SECONDS) {
      return false;
    }
    this.last = focuses.map((focus) => ({ ...focus }));
    this.lastVersion = version;
    this.lastTime = now;
    return true;
  }

  /** Looks again at the next call. */
  reset(): void {
    this.last = [];
    this.lastVersion = Number.NaN;
    this.lastTime = -Infinity;
  }
}

/**
 * Decides for one prop: make its collider (within reach), keep it (held and within reach plus
 * the margin), or free it.
 */
export function keepSolid(focuses: readonly Focus[], x: number, z: number, held: boolean) {
  return withinReach(focuses, x, z, held ? KEEP_MARGIN : 0);
}
