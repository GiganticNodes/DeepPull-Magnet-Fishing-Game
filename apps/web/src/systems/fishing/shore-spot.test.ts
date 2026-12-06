import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE_FRAME, LAKE_IDS, cellRing, type LakeId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { lakeLocation, locationPath } from '../../assets/manifest.ts';
import {
  fishingStanceOf,
  frameToWorld,
  insideOutline,
  lakeFrame,
  parseLocation,
  type LocationData,
} from '../locations/location-data.ts';
import { headingOf } from '../world-layout.ts';
import { aimLimits, aimedCell, restingAim, type AimSite } from './aim.ts';
import {
  GRID_MARGIN_METERS,
  SHORE_BAND_METERS,
  gridDistance,
  outlineDistance,
  shoreSpotAt,
  type ShoreSite,
} from './shore-spot.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

function layout(lakeId: LakeId): LocationData {
  const slug = lakeLocation(lakeId);
  const raw = JSON.parse(readFileSync(path.join(PUBLIC, locationPath(slug)), 'utf8')) as unknown;
  return parseLocation(raw, slug);
}

/** A lake location as the store mounts it, with the stance as its own approach. */
function siteOf(lakeId: LakeId): ShoreSite {
  const data = layout(lakeId);
  const stance = fishingStanceOf(data);
  return {
    data,
    frame: lakeFrame(lakeId),
    stance,
    approach: stance === undefined ? undefined : { x: stance.x, z: stance.z },
  };
}

/** A world point of the frame, on the ground. */
function at(site: ShoreSite, across: number, toward: number) {
  const point = frameToWorld(site.frame, across, toward);
  return { x: point.x, y: 0, z: point.z };
}

/** Bank points every 2 m along the outline, 1.5 m out from the water. */
function bankPoints(site: ShoreSite): { across: number; toward: number }[] {
  const outline = site.data.water.outline;
  const points: { across: number; toward: number }[] = [];
  for (let i = 0; i < outline.length; i += 1) {
    const [a1, t1] = outline[i] ?? [0, 0];
    const [a2, t2] = outline[(i + 1) % outline.length] ?? [0, 0];
    const length = Math.hypot(a2 - a1, t2 - t1);
    if (length < 1e-6) continue;
    const steps = Math.max(1, Math.round(length / 2));
    for (let step = 0; step < steps; step += 1) {
      const share = (step + 0.5) / steps;
      const on = { across: a1 + (a2 - a1) * share, toward: t1 + (t2 - t1) * share };
      // Of the two normals, the one that leaves the water.
      for (const sign of [1, -1]) {
        const across = on.across + (sign * (t2 - t1) * 1.5) / length;
        const toward = on.toward - (sign * (a2 - a1) * 1.5) / length;
        if (!insideOutline(outline, across, toward)) {
          points.push({ across, toward });
          break;
        }
      }
    }
  }
  return points;
}

describe('fishing from the shore (bug 87)', () => {
  it('measures the distance to the water edge and to the grid', () => {
    const square = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const;
    expect(outlineDistance(square, 0, 0)).toBeCloseTo(1);
    expect(outlineDistance(square, 3, 0)).toBeCloseTo(2);
    expect(gridDistance(0, 0)).toBe(0);
    expect(gridDistance(LAKE_FRAME.coreHalf + 3, 0)).toBeCloseTo(3);
    expect(gridDistance(LAKE_FRAME.coreHalf + 3, LAKE_FRAME.coreHalf + 4)).toBeCloseTo(5);
  });

  it('offers the near shore of Forest Lake where the developer stood, off the fishing spot', () => {
    const site = siteOf(2);
    // The spot is at (0, -20); the bank left and right of it along the near shore.
    for (const across of [-12, -6, 6, 12]) {
      const spot = shoreSpotAt(2, site, at(site, across, -21.5), true);
      expect(spot?.lakeId).toBe(2);
      expect(spot?.atSpot).toBe(false);
    }
    // At the spot itself: the location's own stance.
    const own = shoreSpotAt(2, site, at(site, 0.5, -20.5), true);
    expect(own?.atSpot).toBe(true);
    expect(own?.stance).toEqual(site.stance);
  });

  it.each(LAKE_IDS)('offers every bank of lake %i near the grid, facing its middle', (lakeId) => {
    const site = siteOf(lakeId);
    let offered = 0;
    for (const point of bankPoints(site)) {
      if (gridDistance(point.across, point.toward) > GRID_MARGIN_METERS) continue;
      const player = at(site, point.across, point.toward);
      const spot = shoreSpotAt(lakeId, site, player, true);
      expect(spot, `bank (${point.across}, ${point.toward})`).toBeDefined();
      if (spot === undefined || spot.atSpot) continue;
      offered += 1;
      expect(spot.stance.x).toBe(player.x);
      expect(spot.stance.z).toBe(player.z);
      const middle = site.frame.origin;
      expect(spot.stance.heading).toBeCloseTo(headingOf(middle.x - player.x, middle.z - player.z));
      // The aim rests on a Shore cell of the grid, inside the throw range.
      const aimSite: AimSite = { frame: site.frame, stance: spot.stance };
      const aim = restingAim(aimSite);
      const cell = aimedCell(aimSite, aim);
      expect(cell).toBeDefined();
      expect(cellRing(cell ?? 0)).toBeLessThanOrEqual(1);
      expect(aim.distance).toBeLessThanOrEqual(aimLimits(aimSite).maxDistance);
    }
    expect(offered).toBeGreaterThan(10);
  });

  it('offers nothing away from the water, far from the grid, or in the water', () => {
    const site = siteOf(2);
    // 8 m back from the near shore.
    expect(shoreSpotAt(2, site, at(site, 8, -21.5 - SHORE_BAND_METERS - 5), true)).toBeUndefined();
    // On the bank but wading or swimming.
    expect(shoreSpotAt(2, site, at(site, 8, -21.5), false)).toBeUndefined();
    // City River's bank far down the river, out of throwing range of the grid.
    const river = siteOf(3);
    expect(shoreSpotAt(3, river, at(river, 60, -20), true)).toBeUndefined();
    expect(shoreSpotAt(3, river, at(river, 10, -20), true)?.lakeId).toBe(3);
  });

  it('offers a deck over the water (a jetty or a dock) when the player stands on it dry', () => {
    const site = siteOf(1);
    // Inside the outline, between the bank and the grid.
    const spot = shoreSpotAt(1, site, at(site, 8, -LAKE_FRAME.coreHalf - 0.5), true);
    expect(spot?.lakeId).toBe(1);
  });
});
