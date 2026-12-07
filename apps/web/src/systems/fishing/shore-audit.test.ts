import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE_FRAME, LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { lakeLocation, locationPath } from '../../assets/manifest.ts';
import {
  fishingStanceOf,
  frameToWorld,
  insideOutline,
  lakeFrame,
  parseLocation,
} from '../locations/location-data.ts';
import { headingOf } from '../world-layout.ts';
import {
  FAR_STEP_METERS,
  GRID_MARGIN_METERS,
  SHORE_BAND_METERS,
  gridDistance,
  outlineDistance,
  shoreReachAt,
  sideOf,
  type ShoreSite,
} from './shore-spot.ts';

/**
 * Bug 138: the shore audit. Every stretch of every lake's bank offers the fish prompt (a cast,
 * or the reason a cast cannot go from there), and no point of the fields inland does. Walks the
 * shipped layouts of the four lakes every meter along the water's edge.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

function siteOf(lakeId: LakeId): ShoreSite {
  const slug = lakeLocation(lakeId);
  const raw = JSON.parse(readFileSync(path.join(PUBLIC, locationPath(slug)), 'utf8')) as unknown;
  const data = parseLocation(raw, slug);
  const stance = fishingStanceOf(data);
  return {
    data,
    frame: lakeFrame(lakeId),
    stance,
    approach: stance === undefined ? undefined : { x: stance.x, z: stance.z },
  };
}

/** A player on the ground at a frame point, facing the middle of the lake. */
function playerAt(site: ShoreSite, across: number, toward: number) {
  const point = frameToWorld(site.frame, across, toward);
  const middle = site.frame.origin;
  return {
    x: point.x,
    y: 0,
    z: point.z,
    heading: headingOf(middle.x - point.x, middle.z - point.z),
  };
}

/**
 * Points every meter along the water's edge, `offset` meters out of the water (inward for a
 * negative offset), inside the lake's area.
 */
function edgePoints(site: ShoreSite, offset: number): { across: number; toward: number }[] {
  const outline = site.data.water.outline;
  const points: { across: number; toward: number }[] = [];
  const limit = LAKE_FRAME.areaRadius - 2;
  for (let i = 0; i < outline.length; i += 1) {
    const [a1, t1] = outline[i] ?? [0, 0];
    const [a2, t2] = outline[(i + 1) % outline.length] ?? [0, 0];
    const length = Math.hypot(a2 - a1, t2 - t1);
    if (length < 1e-6) continue;
    const steps = Math.max(1, Math.round(length));
    for (let step = 0; step < steps; step += 1) {
      const share = (step + 0.5) / steps;
      const on = { across: a1 + (a2 - a1) * share, toward: t1 + (t2 - t1) * share };
      // The normal that leaves the water, probed a little out.
      let sign = 1;
      const probeA = on.across + ((t2 - t1) * 0.2) / length;
      const probeT = on.toward - ((a2 - a1) * 0.2) / length;
      if (insideOutline(outline, probeA, probeT)) sign = -1;
      const across = on.across + (sign * (t2 - t1) * offset) / length;
      const toward = on.toward - (sign * (a2 - a1) * offset) / length;
      if (Math.hypot(across, toward) > limit) continue;
      points.push({ across, toward });
    }
  }
  return points;
}

describe('the shore audit (bug 138)', () => {
  it.each(LAKE_IDS)('offers the fish prompt along the whole bank of lake %i', (lakeId) => {
    const site = siteOf(lakeId);
    let cast = 0;
    let far = 0;
    for (const offset of [0.3, 1, 2, SHORE_BAND_METERS - 0.2]) {
      for (const point of edgePoints(site, offset)) {
        const where = `lake ${lakeId} (${point.across.toFixed(1)}, ${point.toward.toFixed(1)})`;
        const reach = shoreReachAt(lakeId, site, playerAt(site, point.across, point.toward), 'dry');
        expect(reach, where).toBeDefined();
        if (reach === undefined) continue;
        if (gridDistance(point.across, point.toward) <= GRID_MARGIN_METERS) {
          // In throwing range of the grid: the key fishes from right there.
          expect(reach.kind, where).toBe('cast');
          cast += 1;
        } else {
          // Out of range (the long river quay): the prompt says how far to walk.
          expect(reach.kind === 'hold' && reach.hold.kind, where).toBe('far');
          if (reach.kind === 'hold' && reach.hold.kind === 'far') {
            const short = gridDistance(point.across, point.toward) - GRID_MARGIN_METERS;
            expect(reach.hold.meters).toBeGreaterThanOrEqual(short);
            expect(reach.hold.meters).toBeLessThan(short + FAR_STEP_METERS + 1e-9);
          }
          far += 1;
        }
      }
    }
    expect(cast).toBeGreaterThan(100);
    // Only City River's quay runs past the grid's reach; the ponds and lakes are in range all round.
    if (lakeId === 3) expect(far).toBeGreaterThan(0);
    else expect(far).toBe(0);
  });

  it.each(LAKE_IDS)('offers nothing on the fields inland of lake %i', (lakeId) => {
    const site = siteOf(lakeId);
    let inland = 0;
    for (const offset of [SHORE_BAND_METERS + 1.5, 8, 20]) {
      for (const point of edgePoints(site, offset)) {
        const outline = site.data.water.outline;
        // Another stretch of the same water may lie near (an inlet of the quarry): that is bank.
        if (insideOutline(outline, point.across, point.toward)) continue;
        if (outlineDistance(outline, point.across, point.toward) <= SHORE_BAND_METERS) continue;
        inland += 1;
        const player = playerAt(site, point.across, point.toward);
        const reach = shoreReachAt(lakeId, site, player, 'dry');
        // Only the foot of a high deck (City River's dock stairs) may stand back from the water.
        if (reach !== undefined) {
          expect(reach.kind === 'cast' && reach.spot.atSpot, `lake ${lakeId}`).toBe(true);
        }
      }
    }
    expect(inland).toBeGreaterThan(100);
    // The middle of Town, far from every lake.
    expect(shoreReachAt(lakeId, site, { x: 0, y: 0, z: 0, heading: 0 }, 'dry')).toBeUndefined();
  });

  it('fishes where the developer stood at Village Pond, on the jetty, and among the reeds', () => {
    const site = siteOf(1);
    // Right of the jetty on the shore path, among the cattails (screenshot 87).
    for (const [across, toward] of [
      [8, -25.3],
      [6, -24.8],
      [9.5, -24.6],
      [8.2, -24.2],
    ] as const) {
      const reach = shoreReachAt(1, site, playerAt(site, across, toward), 'dry');
      expect(reach?.kind).toBe('cast');
    }
    // In the shallows at the reeds' feet.
    expect(shoreReachAt(1, site, playerAt(site, 7.5, -23.6), 'shallow')?.kind).toBe('cast');
    // The jetty: the location's own spot.
    const jetty = shoreReachAt(1, site, playerAt(site, 0, -19.31), 'dry');
    expect(jetty?.kind === 'cast' && jetty.spot.atSpot).toBe(true);
  });

  it('asks a wading player onto the bank and leaves a swimmer to the swim hint', () => {
    for (const lakeId of LAKE_IDS) {
      const site = siteOf(lakeId);
      for (const point of edgePoints(site, -1).slice(0, 40)) {
        if (gridDistance(point.across, point.toward) <= 0) continue;
        const player = playerAt(site, point.across, point.toward);
        for (const water of ['wade', 'deep'] as const) {
          const reach = shoreReachAt(lakeId, site, player, water);
          if (reach?.kind === 'cast') continue; // The jetty's deck stands over the water.
          expect(reach?.kind === 'hold' && reach.hold.kind).toBe('wet');
        }
        expect(shoreReachAt(lakeId, site, player, 'swim')).toBeUndefined();
      }
    }
  });

  it('points a player on the far river quay toward the grid', () => {
    const site = siteOf(3);
    // Down the river at across 60, facing the water: the grid lies toward the middle (across 0).
    const player = playerAt(site, 60, -20);
    const reach = shoreReachAt(3, site, player, 'dry');
    expect(reach?.kind === 'hold' && reach.hold.kind).toBe('far');
    if (reach?.kind !== 'hold' || reach.hold.kind !== 'far') return;
    const short = gridDistance(60, -20) - GRID_MARGIN_METERS;
    expect(reach.hold.meters).toBe(Math.ceil(short / FAR_STEP_METERS) * FAR_STEP_METERS);
    const nearest = frameToWorld(site.frame, LAKE_FRAME.coreHalf, -LAKE_FRAME.coreHalf);
    expect(reach.hold.side).toBe(
      sideOf(player.heading, headingOf(nearest.x - player.x, nearest.z - player.z)),
    );
    // Turned to face the grid, it lies ahead; turned away, behind.
    const toward = headingOf(nearest.x - player.x, nearest.z - player.z);
    const facing = shoreReachAt(3, site, { ...player, heading: toward }, 'dry');
    expect(facing?.kind === 'hold' && facing.hold.kind === 'far' && facing.hold.side).toBe('ahead');
    const away = shoreReachAt(3, site, { ...player, heading: toward + Math.PI }, 'dry');
    expect(away?.kind === 'hold' && away.hold.kind === 'far' && away.hold.side).toBe('behind');
  });

  it('names the side a bearing lies on', () => {
    // Facing +Z, +X lies to the left (a larger heading turns left).
    expect(sideOf(0, 0)).toBe('ahead');
    expect(sideOf(0, Math.PI / 2)).toBe('left');
    expect(sideOf(0, -Math.PI / 2)).toBe('right');
    expect(sideOf(0, Math.PI)).toBe('behind');
    expect(sideOf(3, -3)).toBe('ahead');
  });
});
