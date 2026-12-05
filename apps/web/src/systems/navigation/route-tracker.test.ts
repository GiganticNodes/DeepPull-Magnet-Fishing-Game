import { describe, expect, it } from 'vitest';

import { OFF_ROUTE_METERS, createProgress, isOffRoute, routeProgress } from './guidance.ts';
import type { Route } from './road-graph.ts';
import {
  LOOKAHEAD_METERS,
  ON_ROUTE_METERS,
  createRouteLine,
  createTracker,
  needsConnector,
  resetTracker,
  trackRoute,
  trimmedLine,
} from './route-tracker.ts';

/** A route through the given points, as `findRoute` builds them. */
function routeThrough(points: readonly (readonly [number, number])[]): Route {
  const xs = new Float64Array(points.length);
  const zs = new Float64Array(points.length);
  const along = new Float64Array(points.length);
  points.forEach(([x, z], index) => {
    xs[index] = x;
    zs[index] = z;
    if (index > 0) {
      along[index] =
        (along[index - 1] ?? 0) + Math.hypot(x - (xs[index - 1] ?? 0), z - (zs[index - 1] ?? 0));
    }
  });
  return { xs, zs, along, length: along[points.length - 1] ?? 0, onRoads: true };
}

/** An L: 100 m east in two stretches, then 50 m south. */
const L_ROUTE = routeThrough([
  [0, 0],
  [50, 0],
  [100, 0],
  [100, 50],
]);

/** A U: 100 m east, 10 m south, then 100 m back west on a road beside the first one. */
const U_ROUTE = routeThrough([
  [0, 0],
  [100, 0],
  [100, 10],
  [0, 10],
]);

describe('route tracker', () => {
  it('projects the player onto the nearest point of the route', () => {
    const tracker = trackRoute(createTracker(), L_ROUTE, 60, 3);
    expect(tracker.segment).toBe(1);
    expect(tracker.x).toBeCloseTo(60);
    expect(tracker.z).toBeCloseTo(0);
    expect(tracker.offset).toBeCloseTo(3);
    expect(tracker.along).toBeCloseTo(60);
    expect(tracker.playerX).toBe(60);
    expect(tracker.playerZ).toBe(3);

    // Past the corner, on the stretch south.
    trackRoute(tracker, L_ROUTE, 98, 30);
    expect(tracker.segment).toBe(2);
    expect(tracker.x).toBeCloseTo(100);
    expect(tracker.z).toBeCloseTo(30);
    expect(tracker.along).toBeCloseTo(130);
  });

  it('measures the way left along the route, not in a straight line', () => {
    const tracker = trackRoute(createTracker(), L_ROUTE, 20, 0);
    expect(tracker.remaining).toBeCloseTo(130);
    expect(tracker.toGo).toBeCloseTo(130);
    trackRoute(tracker, L_ROUTE, 80, 0);
    expect(tracker.remaining).toBeCloseTo(70);
    trackRoute(tracker, L_ROUTE, 100, 45);
    expect(tracker.remaining).toBeCloseTo(5);
    trackRoute(tracker, L_ROUTE, 100, 60);
    expect(tracker.remaining).toBe(0);
  });

  it('counts down as the player moves on', () => {
    const tracker = createTracker();
    let last = Infinity;
    for (let x = 0; x <= 100; x += 2.5) {
      trackRoute(tracker, L_ROUTE, x, 1);
      expect(tracker.toGo).toBeLessThan(last);
      last = tracker.toGo;
    }
  });

  it('only moves forward: a road beside the route never pulls the player back', () => {
    const tracker = trackRoute(createTracker(), U_ROUTE, 30, 0);
    expect(tracker.segment).toBe(0);
    // Nearer to the way back (4 m) than to the way out (6 m): still on the way out.
    trackRoute(tracker, U_ROUTE, 30, 6);
    // A search of the whole route would have put the player near the end.
    expect(routeProgress(U_ROUTE, 30, 6, createProgress()).along).toBeCloseTo(180);
    expect(tracker.segment).toBe(0);
    expect(tracker.along).toBeCloseTo(30);
    expect(tracker.remaining).toBeCloseTo(180);

    // Round the bend and back west: now on the way back.
    trackRoute(tracker, U_ROUTE, 99, 1);
    trackRoute(tracker, U_ROUTE, 99, 9);
    trackRoute(tracker, U_ROUTE, 70, 10);
    expect(tracker.segment).toBe(2);
    expect(tracker.along).toBeCloseTo(140);
    trackRoute(tracker, U_ROUTE, 30, 9);
    expect(tracker.remaining).toBeCloseTo(30);

    // Standing on the way out again does not undo the progress.
    trackRoute(tracker, U_ROUTE, 30, 0);
    expect(tracker.segment).toBe(2);
    expect(tracker.remaining).toBeCloseTo(30);
    expect(tracker.offset).toBeCloseTo(10);
  });

  it('finds the player again far ahead, after a shortcut or while the maps were closed', () => {
    const route = routeThrough([
      [0, 0],
      [100, 0],
      [200, 0],
      [300, 0],
      [300, 200],
    ]);
    const tracker = trackRoute(createTracker(), route, 5, 0);
    expect(tracker.segment).toBe(0);
    // Well beyond the look ahead.
    expect(400 - tracker.along).toBeGreaterThan(LOOKAHEAD_METERS);
    trackRoute(tracker, route, 302, 150);
    expect(tracker.segment).toBe(3);
    expect(tracker.remaining).toBeCloseTo(50);
    expect(tracker.offset).toBeCloseTo(2);
  });

  it('starts again with a new route, and forgets the route when reset', () => {
    const tracker = trackRoute(createTracker(), U_ROUTE, 70, 10);
    trackRoute(tracker, U_ROUTE, 99, 5);
    trackRoute(tracker, U_ROUTE, 70, 10);
    expect(tracker.segment).toBe(2);
    trackRoute(tracker, L_ROUTE, 10, 0);
    expect(tracker.route).toBe(L_ROUTE);
    expect(tracker.segment).toBe(0);
    expect(tracker.remaining).toBeCloseTo(140);
    resetTracker(tracker);
    expect(tracker.route).toBeUndefined();
    expect(tracker.toGo).toBeNaN();
    expect(trimmedLine(tracker, createRouteLine()).count).toBe(0);
  });

  it('keeps the line ahead only, from the point reached to the end', () => {
    const tracker = trackRoute(createTracker(), L_ROUTE, 60, 2);
    const line = trimmedLine(tracker, createRouteLine());
    expect(line.count).toBe(3);
    expect([line.xs[0], line.zs[0]]).toEqual([60, 0]);
    expect([line.xs[1], line.zs[1]]).toEqual([100, 0]);
    expect([line.xs[2], line.zs[2]]).toEqual([100, 50]);

    // At the start the whole route shows.
    const start = trimmedLine(trackRoute(createTracker(), L_ROUTE, 0, 0), createRouteLine());
    expect(start.count).toBe(4);

    // Near the end only the last bit, in buffers that grow once.
    const small = createRouteLine(1);
    trackRoute(tracker, L_ROUTE, 100, 40);
    trimmedLine(tracker, small);
    expect(small.count).toBe(2);
    expect([small.xs[0], small.zs[0]]).toEqual([100, 40]);
    expect([small.xs[1], small.zs[1]]).toEqual([100, 50]);
    const buffer = small.xs;
    trimmedLine(tracker, small);
    expect(small.xs).toBe(buffer);
  });

  it('tells when the player left the route, and adds the way back to the distance', () => {
    const tracker = trackRoute(createTracker(), L_ROUTE, 40, ON_ROUTE_METERS - 1);
    expect(needsConnector(tracker)).toBe(false);
    expect(tracker.toGo).toBeCloseTo(110);

    trackRoute(tracker, L_ROUTE, 40, ON_ROUTE_METERS + 3);
    expect(needsConnector(tracker)).toBe(true);
    expect(tracker.toGo).toBeCloseTo(113);
    expect(isOffRoute(tracker, false)).toBe(false);

    trackRoute(tracker, L_ROUTE, 40, OFF_ROUTE_METERS.onFoot + 1);
    expect(isOffRoute(tracker, false)).toBe(true);
    expect(isOffRoute(tracker, true)).toBe(false);
    trackRoute(tracker, L_ROUTE, 40, OFF_ROUTE_METERS.driving + 1);
    expect(isOffRoute(tracker, true)).toBe(true);
    // Honest: the meters back to the route count.
    expect(tracker.toGo).toBeCloseTo(110 + OFF_ROUTE_METERS.driving + 1 - ON_ROUTE_METERS);
  });
});
