import type { RouteProgress } from './guidance.ts';
import type { Route } from './road-graph.ts';

/**
 * Following the player along a route, like a satnav: the point of the route the player has
 * reached, the part still ahead (the maps draw only that part), and the meters left. Progress
 * only moves forward: each update searches from the stretch the player reached last, so a road
 * that runs back beside the route never pulls the player back to an earlier stretch. Pure and
 * allocation free per update; the guide and the maps share one tracker (`use-guide.ts`).
 */

/** A player this close to the route is on it, in meters: about half a road's width. */
export const ON_ROUTE_METERS = 5;
/**
 * How far ahead of the reached point an update looks, in meters of route. More than the player
 * covers between two updates at full speed, less than the length of a hairpin's two legs.
 */
export const LOOKAHEAD_METERS = 60;
/**
 * Beyond this many meters from the looked-at stretch, the rest of the route is searched too: the
 * player took a shortcut, or the maps were closed while the vehicle drove on.
 */
export const REACQUIRE_METERS = 12;

/** Where the player is against the route, kept from one update to the next. Mutable. */
export interface RouteTracker extends RouteProgress {
  /** The route tracked; another route starts again from its start. */
  route: Route | undefined;
  /** The index of the first point of the stretch reached: progress never goes below it. */
  segment: number;
  /** The nearest point of the route to the player: where the line ahead starts. */
  x: number;
  z: number;
  /** The player's position at the last update. */
  playerX: number;
  playerZ: number;
  /**
   * The meters the player still has to cover: the way left along the route, plus the way back
   * to the route when the player strayed from it.
   */
  toGo: number;
}

export function createTracker(): RouteTracker {
  return {
    route: undefined,
    segment: 0,
    x: 0,
    z: 0,
    playerX: 0,
    playerZ: 0,
    offset: 0,
    along: 0,
    remaining: 0,
    toGo: Number.NaN,
  };
}

/** Forgets the route: the next update starts from the start of whatever route it gets. */
export function resetTracker(tracker: RouteTracker): void {
  tracker.route = undefined;
  tracker.segment = 0;
  tracker.offset = 0;
  tracker.along = 0;
  tracker.remaining = 0;
  tracker.toGo = Number.NaN;
}

/** The best stretch a search found. Module scratch: searches never run concurrently. */
const found = { segment: 0, t: 0, offset: Infinity };

/**
 * Searches the stretches from `first` on whose start lies at most `reach` meters along the
 * route, for the one nearest to `(x, z)`. Ties go to the earlier stretch.
 */
function searchStretches(route: Route, first: number, reach: number, x: number, z: number): void {
  found.segment = first;
  found.t = 0;
  found.offset = Infinity;
  const last = route.xs.length - 1;
  for (let index = first; index < last; index += 1) {
    if ((route.along[index] ?? 0) > reach) break;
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
    if (offset < found.offset) {
      found.segment = index;
      found.t = t;
      found.offset = offset;
    }
  }
}

/**
 * Moves the tracker to the player at `(x, z)`: the nearest point of the route, searched forward
 * from the stretch reached last, and the meters left from there. Returns the tracker.
 */
export function trackRoute(
  tracker: RouteTracker,
  route: Route,
  x: number,
  z: number,
): RouteTracker {
  if (tracker.route !== route) {
    resetTracker(tracker);
    tracker.route = route;
  }
  tracker.playerX = x;
  tracker.playerZ = z;
  const last = route.xs.length - 1;
  if (last < 1) {
    // A route of one point: the way to it.
    tracker.segment = 0;
    tracker.x = route.xs[0] ?? x;
    tracker.z = route.zs[0] ?? z;
    tracker.offset = Math.hypot(x - tracker.x, z - tracker.z);
    tracker.along = 0;
    tracker.remaining = 0;
    tracker.toGo = Math.max(0, tracker.offset - ON_ROUTE_METERS);
    return tracker;
  }
  const first = Math.min(tracker.segment, last - 1);
  searchStretches(route, first, tracker.along + LOOKAHEAD_METERS, x, z);
  if (found.offset > REACQUIRE_METERS) {
    const nearSegment = found.segment;
    const nearT = found.t;
    const nearOffset = found.offset;
    searchStretches(route, first, Infinity, x, z);
    if (found.offset >= nearOffset) {
      found.segment = nearSegment;
      found.t = nearT;
      found.offset = nearOffset;
    }
  }
  const segment = found.segment;
  const ax = route.xs[segment] ?? 0;
  const az = route.zs[segment] ?? 0;
  const bx = route.xs[segment + 1] ?? ax;
  const bz = route.zs[segment + 1] ?? az;
  const startAlong = route.along[segment] ?? 0;
  const endAlong = route.along[segment + 1] ?? startAlong;
  tracker.segment = segment;
  tracker.x = ax + (bx - ax) * found.t;
  tracker.z = az + (bz - az) * found.t;
  tracker.offset = found.offset;
  tracker.along = startAlong + (endAlong - startAlong) * found.t;
  tracker.remaining = Math.max(0, route.length - tracker.along);
  tracker.toGo = tracker.remaining + Math.max(0, tracker.offset - ON_ROUTE_METERS);
  return tracker;
}

/** True when the player strayed far enough from the route for the maps to draw the way back. */
export function needsConnector(tracker: RouteTracker): boolean {
  return tracker.route !== undefined && tracker.offset > ON_ROUTE_METERS;
}

/** A polyline in buffers that grow when needed: `count` points are valid. */
export interface RouteLine {
  xs: Float64Array;
  zs: Float64Array;
  count: number;
}

export function createRouteLine(capacity = 64): RouteLine {
  return { xs: new Float64Array(capacity), zs: new Float64Array(capacity), count: 0 };
}

/**
 * Fills `out` with the part of the tracked route still ahead: the reached point, then the points
 * after it, to the end. Empty without a route. It allocates only when a longer route outgrows
 * the buffers. Returns `out`.
 */
export function trimmedLine(tracker: RouteTracker, out: RouteLine): RouteLine {
  const route = tracker.route;
  if (route === undefined) {
    out.count = 0;
    return out;
  }
  const points = route.xs.length;
  if (out.xs.length < points + 1) {
    out.xs = new Float64Array(points + 1);
    out.zs = new Float64Array(points + 1);
  }
  out.xs[0] = tracker.x;
  out.zs[0] = tracker.z;
  let count = 1;
  for (let index = tracker.segment + 1; index < points; index += 1) {
    out.xs[count] = route.xs[index] ?? 0;
    out.zs[count] = route.zs[index] ?? 0;
    count += 1;
  }
  out.count = count;
  return out;
}
