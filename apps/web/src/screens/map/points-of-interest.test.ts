import { LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { REGION_BOUNDS, areaAt, lakeSite } from '../../systems/world-layout.ts';
import {
  lakeWaterAt,
  markShows,
  poiNear,
  pointsOfInterest,
  postIdOf,
  reachablePoint,
} from './points-of-interest.ts';

describe('points of interest', () => {
  const pois = pointsOfInterest();

  it('marks every counter of Town inside Town', () => {
    for (const kind of ['merchant', 'workshop', 'stall', 'board', 'museum', 'fuel'] as const) {
      const poi = pois.find((candidate) => candidate.kind === kind);
      expect(poi, kind).toBeDefined();
      expect(areaAt(poi?.x ?? Infinity, poi?.z ?? Infinity)).toBe(0);
    }
  });

  it('marks the end of the road and the fishing spot of each lake, out of the water', () => {
    for (const lakeId of LAKE_IDS) {
      const landing = pois.find((poi) => poi.id === `landing-${lakeId}`);
      const fishing = pois.find((poi) => poi.id === `fishing-${lakeId}`);
      expect(landing?.x).toBeCloseTo(lakeSite(lakeId).landing.x);
      expect(fishing?.lakeId).toBe(lakeId);
      expect(lakeWaterAt(landing?.x ?? 0, landing?.z ?? 0)).toBeUndefined();
      expect(lakeWaterAt(fishing?.x ?? 0, fishing?.z ?? 0)).toBeUndefined();
    }
  });

  it('takes the fishing spots of the shipped layouts when they are loaded', () => {
    const spots = new Map<LakeId, { x: number; z: number }>([[2, { x: 1, z: 2 }]]);
    const fishing = pointsOfInterest(spots).find((poi) => poi.id === 'fishing-2');
    expect(fishing).toMatchObject({ x: 1, z: 2 });
  });

  it('gives every mark a unique id', () => {
    expect(new Set(pois.map((poi) => poi.id)).size).toBe(pois.length);
  });

  it('finds the mark under a click', () => {
    const museum = pois.find((poi) => poi.kind === 'museum');
    expect(museum).toBeDefined();
    if (museum === undefined) return;
    expect(poiNear(pois, museum.x + 2, museum.z, 5)?.id).toBe('museum');
    expect(poiNear(pois, museum.x + 200, museum.z, 5)).toBeUndefined();
  });

  it('marks only the travel posts the player marked, where each post stands', () => {
    expect(pois.some((poi) => poi.kind === 'post')).toBe(false);
    const marked = pointsOfInterest(new Map(), new Set(['town', 'forest-camp']));
    const posts = marked.filter((poi) => poi.kind === 'post');
    expect(posts.map((poi) => postIdOf(poi))).toEqual(['town', 'forest-camp']);
    expect(posts.map((poi) => poi.label)).toEqual(['Town square', 'Forest camp']);
    expect(new Set(marked.map((poi) => poi.id)).size).toBe(marked.length);
  });

  it('shows the crowded marks only once there is room', () => {
    expect(markShows('merchant', 0.3)).toBe(false);
    expect(markShows('merchant', 1)).toBe(true);
    expect(markShows('fishing', 1)).toBe(false);
    expect(markShows('fishing', 2)).toBe(true);
    expect(markShows('landing', 0.05)).toBe(true);
    expect(markShows('post', 0.2)).toBe(false);
    expect(markShows('post', 0.5)).toBe(true);
  });
});

describe('reachable waypoints', () => {
  it('keeps a waypoint on land where it was set', () => {
    expect(reachablePoint(40, 300)).toEqual({ x: 40, z: 300 });
  });

  it('moves a waypoint in a lake to its fishing spot', () => {
    for (const lakeId of LAKE_IDS) {
      const site = lakeSite(lakeId);
      expect(lakeWaterAt(site.center.x, site.center.z)).toBe(lakeId);
      const point = reachablePoint(site.center.x + 3, site.center.z - 2);
      expect(point.x).toBeCloseTo(site.fishingSpot.x);
      expect(point.z).toBeCloseTo(site.fishingSpot.z);
    }
  });

  it('keeps a waypoint inside the region', () => {
    const point = reachablePoint(REGION_BOUNDS.maxX + 5_000, REGION_BOUNDS.minZ - 5_000);
    expect(point.x).toBeLessThan(REGION_BOUNDS.maxX);
    expect(point.z).toBeGreaterThan(REGION_BOUNDS.minZ);
  });
});
