import type { Route } from './road-graph.ts';

/**
 * Following a route: where the player is along it, whether the player left it, and whether the
 * player arrived. Pure; the guide (`use-guide.ts`) calls these a few times per second.
 */

/** Where a point lies against a route. Mutable: the guide keeps one. */
export interface RouteProgress {
  /** Meters from the point to the nearest point of the route. */
  offset: number;
  /** Meters along the route to that nearest point. */
  along: number;
  /** Meters left from there to the end of the route. */
  remaining: number;
}

export function createProgress(): RouteProgress {
  return { offset: 0, along: 0, remaining: 0 };
}

/**
 * Where `(x, z)` lies against a route: its nearest point and the meters left from there. Ties go
 * to the later stretch, so a route that doubles back on itself counts the player as further on.
 */
export function routeProgress(
  route: Route,
  x: number,
  z: number,
  out: RouteProgress,
): RouteProgress {
  let bestOffset = Infinity;
  let bestAlong = 0;
  for (let index = 0; index < route.xs.length - 1; index += 1) {
    const ax = route.xs[index] ?? 0;
    const az = route.zs[index] ?? 0;
    const dx = (route.xs[index + 1] ?? 0) - ax;
    const dz = (route.zs[index + 1] ?? 0) - az;
    const lengthSquared = dx * dx + dz * dz;
    const t =
      lengthSquared === 0
        ? 0
        : Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / lengthSquared));
    const offset = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
    if (offset <= bestOffset) {
      bestOffset = offset;
      bestAlong = (route.along[index] ?? 0) + Math.sqrt(lengthSquared) * t;
    }
  }
  if (!Number.isFinite(bestOffset)) {
    // A route of one point: the distance to it.
    bestOffset = Math.hypot(x - (route.xs[0] ?? 0), z - (route.zs[0] ?? 0));
  }
  out.offset = bestOffset;
  out.along = bestAlong;
  out.remaining = Math.max(0, route.length - bestAlong);
  return out;
}

/** A player this far from the route left it, in meters: at the wheel, and on foot. */
export const OFF_ROUTE_METERS = { driving: 30, onFoot: 18 } as const;
/** A player this close to the target has arrived, in meters. */
export const ARRIVAL_METERS = { driving: 16, onFoot: 7 } as const;
/** A new route is computed at most this often while the player is off the route, in seconds. */
export const REROUTE_SECONDS = 1.5;

/** True when the player is far enough from the route to need a new one. */
export function isOffRoute(progress: RouteProgress, driving: boolean): boolean {
  return progress.offset > (driving ? OFF_ROUTE_METERS.driving : OFF_ROUTE_METERS.onFoot);
}

/** True when `(x, z)` is close enough to the target to stop the guidance. */
export function hasArrived(
  target: { readonly x: number; readonly z: number },
  x: number,
  z: number,
  driving: boolean,
): boolean {
  return (
    Math.hypot(target.x - x, target.z - z) <=
    (driving ? ARRIVAL_METERS.driving : ARRIVAL_METERS.onFoot)
  );
}

/**
 * The distance left as the HUD shows it, in whole meters: every meter for the last 100 m, so the
 * number follows the player on the final approach, then steps of 10 m under a kilometer and of
 * 100 m beyond, so a long way counts down calmly while driving.
 */
export function shownRemaining(meters: number): number {
  if (!Number.isFinite(meters) || meters <= 0) return 0;
  const step = meters < 100 ? 1 : meters < 1_000 ? 10 : 100;
  return Math.max(step, Math.round(meters / step) * step);
}
