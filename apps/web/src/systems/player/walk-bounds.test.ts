import { LAKE_IDS, type LocationId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { confine } from '../../entities/player/on-foot.ts';
import { roadFencePanels } from '../placement/road-fences.ts';
import { lampPosts, roadSigns } from '../terrain/furniture.ts';
import {
  LAKE_AREA_RADIUS_METERS,
  TOWN_RADIUS_METERS,
  areaAt,
  forwardOf,
  lakeSite,
  placeOf,
  pointAlong,
  roadLength,
  type Place,
} from '../world-layout.ts';
import {
  FOREIGN_AREA_MARGIN_METERS,
  LOCATION_SEAM_METERS,
  WALK_BOUNDS,
  WATER_MARGIN_METERS,
  onLocationGround,
  walkStep,
  walkable,
} from './walk-bounds.ts';

const PLACES: readonly LocationId[] = [0, ...LAKE_IDS];

/** A walk of many small steps toward `goal`, as the rig takes them, until it stops moving. */
function walk(area: LocationId, start: Place, goal: Place, stride = 0.1) {
  let at = start;
  let closed: LocationId | undefined;
  const largest = { jump: 0 };
  for (let step = 0; step < 100_000; step += 1) {
    const dx = goal.x - at.x;
    const dz = goal.z - at.z;
    const left = Math.hypot(dx, dz);
    if (left < 1e-6) break;
    const length = Math.min(stride, left);
    const next = walkStep(area, at, {
      x: at.x + (dx / left) * length,
      z: at.z + (dz / left) * length,
    });
    largest.jump = Math.max(largest.jump, Math.hypot(next.x - at.x, next.z - at.z));
    closed ??= next.closed;
    if (Math.hypot(next.x - at.x, next.z - at.z) < 1e-9) break;
    at = { x: next.x, z: next.z };
  }
  return { at, closed, largestJump: largest.jump };
}

function distanceTo(place: LocationId, point: Place): number {
  const center = placeOf(place);
  return Math.hypot(point.x - center.x, point.z - center.z);
}

describe('where the player may walk on foot', () => {
  it('walks out of every place along every road, past the town edge and the first lamps', () => {
    for (const lakeId of LAKE_IDS) {
      // From the town junction to the edge of the lake area, every two meters of the road.
      const end = roadLength(lakeId) - LAKE_AREA_RADIUS_METERS - FOREIGN_AREA_MARGIN_METERS;
      for (let meters = 0; meters <= end; meters += 2) {
        expect(walkable(0, pointAlong(lakeId, meters)), `road ${lakeId} at ${meters} m`).toBe(true);
      }
      // From the lake back toward Town, up to the town edge.
      for (let meters = TOWN_RADIUS_METERS + 2; meters <= roadLength(lakeId); meters += 2) {
        const point = pointAlong(lakeId, meters);
        if (areaAt(point.x, point.z) === lakeId && !walkable(lakeId, point)) {
          // Only the water of the own lake, where the road ends at its shore.
          continue;
        }
        expect(walkable(lakeId, point), `road ${lakeId} at ${meters} m from its lake`).toBe(true);
      }
    }
  });

  it('walks the whole road from Town to the first lamp and beyond without a stop', () => {
    for (const lakeId of LAKE_IDS) {
      const start = pointAlong(lakeId, 100);
      const goal = pointAlong(lakeId, 140);
      const { at, closed } = walk(0, start, goal);
      expect(Math.hypot(at.x - goal.x, at.z - goal.z), `road ${lakeId}`).toBeLessThan(1e-6);
      expect(closed).toBeUndefined();
    }
  });

  it('reaches every street lamp, fence, and road sign from Town', () => {
    const props = [...lampPosts(), ...roadFencePanels(), ...roadSigns().map((sign) => sign.pose)];
    for (const prop of props) {
      const area = areaAt(prop.x, prop.z);
      if (area !== undefined && area !== 0) continue;
      expect(walkable(0, prop), `${prop.x.toFixed(1)}, ${prop.z.toFixed(1)}`).toBe(true);
    }
  });

  it('leaves the open region alone and stops a walk into another place at its edge', () => {
    const between = { x: 300, z: 40 };
    expect(areaAt(between.x, between.z)).toBeUndefined();
    for (const area of PLACES) {
      expect(walkStep(area, { x: 299.9, z: 40 }, between)).toEqual({
        ...between,
        closed: undefined,
      });
    }

    // A player at Village Pond walking into Town stops just outside the town edge.
    const { at, closed } = walk(1, { x: 0, z: -180 }, { x: 0, z: 0 });
    expect(closed).toBe(0);
    expect(distanceTo(0, at)).toBeCloseTo(TOWN_RADIUS_METERS + FOREIGN_AREA_MARGIN_METERS, 6);
    expect(at.x).toBeCloseTo(0, 6);
  });

  it('keeps a player out of the lakes the player has not traveled to', () => {
    for (const lakeId of LAKE_IDS) {
      const center = placeOf(lakeId);
      const outside = { x: center.x, z: center.z + LAKE_AREA_RADIUS_METERS + 30 };
      for (const area of PLACES) {
        if (area === lakeId) continue;
        const { at, closed } = walk(area, outside, center);
        expect(closed, `lake ${lakeId} for a player at ${area}`).toBe(lakeId);
        expect(distanceTo(lakeId, at)).toBeCloseTo(
          LAKE_AREA_RADIUS_METERS + FOREIGN_AREA_MARGIN_METERS,
          6,
        );
      }
    }
  });

  it('never moves a player who got out of the vehicle inside a closed place, and lets it walk out', () => {
    for (const lakeId of LAKE_IDS) {
      const site = lakeSite(lakeId);
      const forward = forwardOf(site.heading);
      // On the shore, between the water and the edge of the area: a player whose place is Town.
      const shore = site.size / 2 + WATER_MARGIN_METERS + 4;
      const exit = { x: site.center.x - forward.x * shore, z: site.center.z - forward.z * shore };
      expect(areaAt(exit.x, exit.z)).toBe(lakeId);

      // Standing still: the first step after getting out does not move the player at all.
      expect(walkStep(0, exit, exit)).toEqual({ ...exit, closed: undefined });

      // Walking around inside: no stop, no jump.
      const around = { x: exit.x - forward.z * 12, z: exit.z + forward.x * 12 };
      const inside = walk(0, exit, around);
      expect(Math.hypot(inside.at.x - around.x, inside.at.z - around.z)).toBeLessThan(1e-6);
      expect(inside.largestJump).toBeLessThanOrEqual(0.1 + 1e-9);

      // And out of the area, away from the lake: free all the way.
      const away = {
        x: site.center.x - forward.x * (LAKE_AREA_RADIUS_METERS + 40),
        z: site.center.z - forward.z * (LAKE_AREA_RADIUS_METERS + 40),
      };
      const out = walk(0, around, away);
      expect(Math.hypot(out.at.x - away.x, out.at.z - away.z), `lake ${lakeId}`).toBeLessThan(1e-6);
      expect(out.largestJump).toBeLessThanOrEqual(0.1 + 1e-9);
      expect(out.closed).toBeUndefined();

      // Back again from outside: now the edge holds.
      expect(walk(0, away, site.center).closed).toBe(lakeId);
    }
  });

  it('never moves a player put down past the edge of the world, and lets it walk back', () => {
    const outside = { x: WALK_BOUNDS.maxX + 5, z: 0 };
    expect(walkStep(0, outside, outside)).toEqual({ ...outside, closed: undefined });
    // Farther out is held where the player stands; back in is free.
    expect(walkStep(0, outside, { x: outside.x + 0.1, z: 0.1 })).toEqual({
      x: outside.x,
      z: 0.1,
      closed: undefined,
    });
    expect(walkStep(0, outside, { x: outside.x - 0.1, z: 0 }).x).toBeCloseTo(outside.x - 0.1, 9);
    // From inside, the edge holds.
    expect(walkStep(0, { x: 0, z: WALK_BOUNDS.maxZ }, { x: 0, z: 1e5 }).z).toBe(WALK_BOUNDS.maxZ);
    // Town's middle is walkable; the middle of every lake is its water.
    for (const place of PLACES) expect(walkable(0, placeOf(place))).toBe(place === 0);
  });

  it('keeps the walk off the water of a lake, but never pushes a player already on it', () => {
    for (const lakeId of LAKE_IDS) {
      const site = lakeSite(lakeId);
      const forward = forwardOf(site.heading);
      const shore = site.size / 2 + WATER_MARGIN_METERS + 3;
      const start = { x: site.center.x - forward.x * shore, z: site.center.z - forward.z * shore };
      const { at } = walk(lakeId, start, site.center);
      const along = (at.x - site.center.x) * forward.x + (at.z - site.center.z) * forward.z;
      expect(Math.abs(along)).toBeCloseTo(site.size / 2 + WATER_MARGIN_METERS, 6);
      // On the water already (put down on a dock of the placeholder): not moved.
      expect(confine(lakeId, site.center, site.center)).toEqual({
        ...site.center,
        closed: undefined,
      });
      // On a location's own ground the colliders keep the footing: the square does not count.
      const onDock = walkStep(
        lakeId,
        start,
        { x: start.x + forward.x, z: start.z + forward.z },
        false,
      );
      expect(onDock.x).toBeCloseTo(start.x + forward.x, 9);
    }
  });

  it('walks on the location ground inside the own lake area and on the terrain past it', () => {
    for (const lakeId of LAKE_IDS) {
      const center = placeOf(lakeId);
      const inner = LAKE_AREA_RADIUS_METERS - LOCATION_SEAM_METERS;
      expect(onLocationGround(lakeId, center)).toBe(true);
      expect(onLocationGround(lakeId, { x: center.x + inner - 0.1, z: center.z })).toBe(true);
      expect(onLocationGround(lakeId, { x: center.x + inner + 0.1, z: center.z })).toBe(false);
      expect(onLocationGround(0, center)).toBe(false);
    }
    expect(onLocationGround(0, { x: 0, z: 0 })).toBe(false);
  });
});
