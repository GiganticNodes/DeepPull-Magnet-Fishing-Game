import { describe, expect, it } from 'vitest';

import { lakeSite, placeOf } from '../world-layout.ts';
import type { Trip } from '../world-sync.ts';
import { createFix } from './navigator.ts';
import { buildRoadGraph, findRoute } from './road-graph.ts';
import { guideFeed, guideTargetOf, trackFix } from './use-guide.ts';

const TRIP: Trip = {
  from: 0,
  to: 2,
  startedAt: 100,
  arrivalTime: 167,
  tow: false,
  known: true,
  reached: false,
};

describe('guide target', () => {
  it('leads to the waypoint first', () => {
    expect(guideTargetOf({ x: 5, z: 6, label: 'Museum' }, TRIP)).toEqual({
      kind: 'waypoint',
      x: 5,
      z: 6,
      label: 'Museum',
    });
    expect(guideTargetOf({ x: 5, z: 6 }, undefined)?.label).toBe('Waypoint');
  });

  it('leads to the end of the road of the trip under way', () => {
    const landing = lakeSite(2).landing;
    expect(guideTargetOf(undefined, TRIP)).toEqual({
      kind: 'trip',
      x: landing.x,
      z: landing.z,
      label: 'Forest Lake',
    });
    const home = guideTargetOf(undefined, { ...TRIP, from: 2, to: 0 });
    expect(home).toMatchObject({ kind: 'trip', ...placeOf(0), label: 'Town' });
  });

  it('stays quiet for a tow, after the arrival, and without a trip', () => {
    expect(guideTargetOf(undefined, { ...TRIP, tow: true })).toBeUndefined();
    expect(guideTargetOf(undefined, { ...TRIP, reached: true })).toBeUndefined();
    expect(guideTargetOf(undefined, undefined)).toBeUndefined();
  });
});

describe('tracking the fix', () => {
  const graph = buildRoadGraph([
    [
      { x: 0, z: 0 },
      { x: 200, z: 0 },
    ],
  ]);
  const route = findRoute(graph, { x: 0, z: 0 }, { x: 200, z: 0 });

  it('follows a live player and keeps its place while the fix only stands in', () => {
    const fix = { ...createFix(), x: 80, z: 0, live: true };
    expect(trackFix(route, fix)).toBe(true);
    expect(guideFeed.tracker.remaining).toBeCloseTo(120);

    // Between two rigs the fix shows the area's center: the progress stays.
    const standIn = { ...createFix(), x: 0, z: 0, live: false };
    expect(trackFix(route, standIn)).toBe(false);
    expect(guideFeed.tracker.remaining).toBeCloseTo(120);

    // A new route is tracked at once, even from a stand in.
    const next = findRoute(graph, { x: 0, z: 0 }, { x: 150, z: 0 });
    trackFix(next, standIn);
    expect(guideFeed.tracker.route).toBe(next);
    expect(guideFeed.tracker.remaining).toBeCloseTo(150);
  });
});
