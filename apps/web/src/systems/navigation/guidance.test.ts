import { describe, expect, it } from 'vitest';

import {
  ARRIVAL_METERS,
  OFF_ROUTE_METERS,
  createProgress,
  hasArrived,
  isOffRoute,
  routeProgress,
  shownRemaining,
} from './guidance.ts';
import { buildRoadGraph, findRoute } from './road-graph.ts';

/** An L shaped route: 100 m east, then 50 m south. */
const ROUTE = findRoute(
  buildRoadGraph([
    [
      { x: 0, z: 0 },
      { x: 100, z: 0 },
      { x: 100, z: 50 },
    ],
  ]),
  { x: 0, z: 0 },
  { x: 100, z: 50 },
);

describe('route progress', () => {
  it('measures the way left from the nearest point of the route', () => {
    expect(ROUTE.length).toBeCloseTo(150);
    const progress = routeProgress(ROUTE, 40, 3, createProgress());
    expect(progress.offset).toBeCloseTo(3);
    expect(progress.along).toBeCloseTo(40);
    expect(progress.remaining).toBeCloseTo(110);
    routeProgress(ROUTE, 103, 30, progress);
    expect(progress.remaining).toBeCloseTo(20);
    routeProgress(ROUTE, 100, 80, progress);
    expect(progress.remaining).toBe(0);
  });

  it('tells when the player left the route', () => {
    const near = routeProgress(ROUTE, 50, OFF_ROUTE_METERS.onFoot - 1, createProgress());
    expect(isOffRoute(near, false)).toBe(false);
    const far = routeProgress(ROUTE, 50, OFF_ROUTE_METERS.onFoot + 1, createProgress());
    expect(isOffRoute(far, false)).toBe(true);
    // At the wheel the route is wider: the road is.
    expect(isOffRoute(far, true)).toBe(false);
    const lost = routeProgress(ROUTE, 50, OFF_ROUTE_METERS.driving + 1, createProgress());
    expect(isOffRoute(lost, true)).toBe(true);
  });

  it('tells when the player arrived', () => {
    const target = { x: 100, z: 50 };
    expect(hasArrived(target, 100, 50 + ARRIVAL_METERS.onFoot - 0.5, false)).toBe(true);
    expect(hasArrived(target, 100, 50 + ARRIVAL_METERS.onFoot + 0.5, false)).toBe(false);
    expect(hasArrived(target, 100, 50 + ARRIVAL_METERS.onFoot + 0.5, true)).toBe(true);
    expect(hasArrived(target, 100, 50 + ARRIVAL_METERS.driving + 0.5, true)).toBe(false);
  });

  it('rounds the distance it shows to calm steps', () => {
    expect(shownRemaining(0)).toBe(0);
    expect(shownRemaining(Number.NaN)).toBe(0);
    expect(shownRemaining(0.3)).toBe(1);
    expect(shownRemaining(3)).toBe(3);
    expect(shownRemaining(87.6)).toBe(88);
    expect(shownRemaining(99.4)).toBe(99);
    expect(shownRemaining(104)).toBe(100);
    expect(shownRemaining(344)).toBe(340);
    expect(shownRemaining(1_249)).toBe(1_200);
    expect(shownRemaining(2_460)).toBe(2_500);
  });
});
