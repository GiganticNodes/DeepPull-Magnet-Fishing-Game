import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  CELL_COUNT,
  GRID_SIZE,
  LAKE_CELL_METERS,
  LAKE_FRAME,
  LAKE_IDS,
  ZONES,
  cableLevelToReach,
  cellRing,
  cellZone,
  zoneCableLevel,
  type LakeId,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  lakeLocation,
  locationAvailable,
  locationPath,
  type LocationSlug,
} from '../../assets/manifest.ts';
import {
  fishingStanceOf,
  frameToWorld,
  lakeFrame,
  parseLocation,
} from '../locations/location-data.ts';
import { headingOf } from '../world-layout.ts';
import { castBlocker } from '../fishing-flow.ts';
import { castAnchor } from './cast-reach.ts';
import {
  AIM_SWING,
  MIN_THROW_METERS,
  aimAt,
  aimLimits,
  aimedCell,
  angleGap,
  cellAtPoint,
  cellCenterPoint,
  clampAim,
  gridSpot,
  landingPoint,
  restingAim,
  type AimSite,
} from './aim.ts';

const HALF = LAKE_FRAME.coreHalf;

/** The fishing spots of the shipped layouts, in frame meters (across, toward). */
const SPOTS: Readonly<Record<LakeId, readonly [number, number]>> = {
  1: [0, -19.31],
  2: [0, -20],
  3: [-14.271, -19.6],
  4: [6.5, -24.5],
};

/** A site as the layouts give it: the spot in the lake's frame, facing the grid's middle. */
function siteOf(lakeId: LakeId, spot: readonly [number, number] = SPOTS[lakeId]): AimSite {
  const frame = lakeFrame(lakeId);
  const at = frameToWorld(frame, spot[0], spot[1]);
  return {
    frame,
    stance: { x: at.x, z: at.z, heading: headingOf(frame.origin.x - at.x, frame.origin.z - at.z) },
  };
}

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');
function shippedSite(lakeId: LakeId): AimSite | undefined {
  const slug: LocationSlug = lakeLocation(lakeId);
  if (!locationAvailable(slug)) return undefined;
  const raw = JSON.parse(readFileSync(path.join(PUBLIC, locationPath(slug)), 'utf8')) as Record<
    string,
    unknown
  >;
  const data = parseLocation(raw, slug);
  const stance = fishingStanceOf(data);
  return stance === undefined ? undefined : { frame: lakeFrame(lakeId), stance };
}

describe('the grid under a point', () => {
  it('numbers columns across and rows from the far shore, like the contract cells', () => {
    expect(gridSpot(-HALF + 0.01, HALF - 0.01)).toEqual({ column: 0, row: 0 });
    expect(gridSpot(HALF - 0.01, HALF - 0.01)).toEqual({ column: GRID_SIZE - 1, row: 0 });
    expect(gridSpot(-HALF + 0.01, -HALF + 0.01)).toEqual({ column: 0, row: GRID_SIZE - 1 });
    expect(gridSpot(0.01, 0.01)).toEqual({ column: 6, row: 5 });
  });

  it('is off the grid past every edge, and for nonsense', () => {
    expect(gridSpot(-HALF - 0.01, 0)).toBeUndefined();
    expect(gridSpot(HALF, 0)).toBeUndefined();
    expect(gridSpot(0, HALF + 0.01)).toBeUndefined();
    expect(gridSpot(0, -HALF)).toBeUndefined();
    expect(gridSpot(Number.NaN, 0)).toBeUndefined();
    expect(gridSpot(0, Number.POSITIVE_INFINITY)).toBeUndefined();
  });
});

describe.each(LAKE_IDS)('aiming at lake %i', (lakeId) => {
  const site = siteOf(lakeId);
  const limits = aimLimits(site);

  it('finds every cell at its own middle, in the zone the contract gives it', () => {
    for (let cell = 0; cell < CELL_COUNT; cell += 1) {
      const center = cellCenterPoint(site.frame, cell);
      expect(cellAtPoint(site.frame, center.x, center.z)).toBe(cell);
      const aim = aimAt(site, center);
      expect(aimedCell(site, aim)).toBe(cell);
      expect(ZONES[cellZone(cell)].minRing).toBeLessThanOrEqual(cellRing(cell));
    }
  });

  it('reaches every cell with a throw inside its range and swing', () => {
    for (let cell = 0; cell < CELL_COUNT; cell += 1) {
      const aim = aimAt(site, cellCenterPoint(site.frame, cell));
      expect(aim.distance).toBeGreaterThanOrEqual(limits.minDistance);
      expect(aim.distance).toBeLessThanOrEqual(limits.maxDistance);
      expect(Math.abs(angleGap(limits.middle, aim.heading))).toBeLessThanOrEqual(AIM_SWING);
      expect(clampAim(limits, aim)).toEqual(
        expect.objectContaining({ distance: expect.closeTo(aim.distance, 9) as number }),
      );
    }
  });

  it('keeps the cells at the grid edges apart, a hair either side of each line', () => {
    const eps = 0.01;
    for (let line = 1; line < GRID_SIZE; line += 1) {
      const across = -HALF + line * LAKE_CELL_METERS;
      const left = frameToWorld(site.frame, across - eps, 1.5);
      const right = frameToWorld(site.frame, across + eps, 1.5);
      const a = cellAtPoint(site.frame, left.x, left.z);
      const b = cellAtPoint(site.frame, right.x, right.z);
      expect(a).toBeDefined();
      expect((b ?? 0) - (a ?? 0)).toBe(1);
    }
  });

  it('lands off the grid on the near bank and past the far shore', () => {
    const near = frameToWorld(site.frame, 0, -HALF - 1);
    expect(cellAtPoint(site.frame, near.x, near.z)).toBeUndefined();
    const far = aimAt(site, frameToWorld(site.frame, 0, HALF + 1));
    expect(aimedCell(site, far)).toBeUndefined();
  });

  it('holds a wild aim inside the range: never behind the angler, never past the far corner', () => {
    const behind = clampAim(limits, { heading: limits.middle + Math.PI, distance: 999 });
    expect(Math.abs(angleGap(limits.middle, behind.heading))).toBeCloseTo(AIM_SWING, 9);
    expect(behind.distance).toBe(limits.maxDistance);
    const short = clampAim(limits, { heading: limits.middle, distance: -5 });
    expect(short.distance).toBe(MIN_THROW_METERS);
    const broken = clampAim(limits, { heading: limits.middle, distance: Number.NaN });
    expect(broken.distance).toBe(MIN_THROW_METERS);
  });

  it('rests on the nearest Shore cell of the second ring, which every cable reaches', () => {
    const cell = aimedCell(site, restingAim(site));
    expect(cell).toBeDefined();
    expect(cellRing(cell ?? 0)).toBe(1);
    expect(zoneCableLevel(cellZone(cell ?? 0))).toBe(1);
  });

  it('names the cable that reaches the middle before the throw, from where the angler stands', () => {
    const angler = { vehicleClass: 1, cableLevel: 1, magnetLevel: [1, 0, 0, 0], lastCastAt: 0n };
    const middle = frameToWorld(site.frame, 0.5, 0.5);
    const deep = cellAtPoint(site.frame, middle.x, middle.z) ?? -1;
    const anchor = castAnchor(site);
    // The middle is 5 to 6 cells from the nearest bank cell: beyond cable 1 from anywhere.
    const needed = cableLevelToReach(anchor, deep);
    expect(needed).toBeGreaterThan(1);
    expect(castBlocker(angler, deep, 1, 1_000, anchor)).toEqual({ kind: 'reach', needed });
    expect(castBlocker({ ...angler, cableLevel: 3 }, deep, 1, 1_000, anchor)).toBeUndefined();
  });

  it('lands a throw where its aim points', () => {
    const aim = { heading: limits.middle, distance: 10 };
    const point = landingPoint(site, aim);
    expect(Math.hypot(point.x - site.stance.x, point.z - site.stance.z)).toBeCloseTo(10, 9);
    expect(aimAt(site, point).heading).toBeCloseTo(limits.middle, 9);
  });
});

describe.each(LAKE_IDS)('the shipped stance of lake %i', (lakeId) => {
  const shipped = shippedSite(lakeId);
  it.skipIf(shipped === undefined)('reaches every cell from where the angler stands', () => {
    if (shipped === undefined) return;
    const limits = aimLimits(shipped);
    for (let cell = 0; cell < CELL_COUNT; cell += 1) {
      const aim = aimAt(shipped, cellCenterPoint(shipped.frame, cell));
      expect(clampAim(limits, aim).distance).toBeCloseTo(aim.distance, 9);
      expect(aimedCell(shipped, clampAim(limits, aim))).toBe(cell);
    }
  });
});
