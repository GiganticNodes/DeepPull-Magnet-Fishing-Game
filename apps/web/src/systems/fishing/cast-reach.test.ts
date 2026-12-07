import {
  LAKE_CELL_METERS,
  LAKE_FRAME,
  LAKE_IDS,
  cellIndex,
  cellRing,
  type LakeId,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { frameToWorld, lakeFrame, worldToFrame } from '../locations/location-data.ts';
import { headingOf } from '../world-layout.ts';
import {
  aimAt,
  aimLimits,
  cellAtPoint,
  cellCenterPoint,
  landingPoint,
  type AimSite,
} from './aim.ts';
import {
  REACH_EDGE_METERS,
  anchorCellAt,
  cableLevelOf,
  cableReachMeters,
  castAnchor,
  cellInReach,
  clampToReach,
  levelForPoint,
  pointInReach,
  reachArc,
} from './cast-reach.ts';

const HALF = LAKE_FRAME.coreHalf;

/** The fishing spots of the shipped layouts, in frame meters (across, toward). */
const SPOTS: Readonly<Record<LakeId, readonly [number, number]>> = {
  1: [0, -19.31],
  2: [0, -20],
  3: [-14.271, -19.6],
  4: [6.5, -24.5],
};

/** A site at a spot in the lake's frame, facing the grid's middle. */
function siteOf(lakeId: LakeId, spot: readonly [number, number] = SPOTS[lakeId]): AimSite {
  const frame = lakeFrame(lakeId);
  const at = frameToWorld(frame, spot[0], spot[1]);
  return {
    frame,
    stance: { x: at.x, z: at.z, heading: headingOf(frame.origin.x - at.x, frame.origin.z - at.z) },
  };
}

describe('the reach of each cable level', () => {
  it('reaches 9 m, 15 m and the whole lake, at 3 m per cell on every lake', () => {
    expect(LAKE_CELL_METERS).toBe(3);
    expect([1, 2, 3].map(cableReachMeters)).toEqual([9, 15, 48]);
    expect(cableReachMeters(3)).toBeGreaterThanOrEqual(Math.hypot(2 * HALF, 2 * HALF) - 3);
  });

  it('holds the profile number to a cable level', () => {
    expect([0, 1, 2, 3, 9].map(cableLevelOf)).toEqual([1, 1, 2, 3, 3]);
  });
});

describe.each(LAKE_IDS)('the anchor at lake %i', (lakeId) => {
  const frame = lakeFrame(lakeId);
  const at = (across: number, toward: number): number => {
    const point = frameToWorld(frame, across, toward);
    return anchorCellAt(frame, point.x, point.z);
  };

  it('is the shore cell nearest to where the angler stands', () => {
    const anchor = castAnchor(siteOf(lakeId));
    expect(cellRing(anchor)).toBe(0);
    // Standing south of the grid (toward below its middle) anchors on the last row.
    expect(Math.floor(anchor / 12)).toBe(11);
  });

  it('follows the angler along the bank', () => {
    expect(at(-HALF - 1, 0.5 * LAKE_CELL_METERS)).toBe(cellIndex(0, 5));
    expect(at(HALF + 1, 0.5 * LAKE_CELL_METERS)).toBe(cellIndex(11, 5));
    expect(at(-HALF + 1.5, HALF + 2)).toBe(cellIndex(0, 0));
    expect(at(HALF - 1.5, -HALF - 2)).toBe(cellIndex(11, 11));
    // Out on the water the nearest bank cell is taken, never a cell of an inner ring.
    expect(cellRing(at(0.3, 0.2))).toBe(0);
  });

  it('turns meters on the water into cells of reach', () => {
    const anchor = cellIndex(0, 5);
    const from = cellCenterPoint(frame, anchor);
    const out = (meters: number) => frameToWorld(frame, -HALF + 1.5 + meters, HALF - 16.5);
    expect(Math.hypot(out(0).x - from.x, out(0).z - from.z)).toBeCloseTo(0, 6);
    expect(pointInReach(frame, out(9), anchor, 1)).toBe(true);
    expect(pointInReach(frame, out(12), anchor, 1)).toBe(false);
    expect(pointInReach(frame, out(15), anchor, 2)).toBe(true);
    expect(pointInReach(frame, out(18), anchor, 2)).toBe(false);
    expect(pointInReach(frame, out(33), anchor, 3)).toBe(true);
    // The bank in front of the angler is within the circle, not out of reach.
    expect(pointInReach(frame, out(-2), anchor, 1)).toBe(true);
  });

  it('asks for the lowest cable level that reaches a point from here', () => {
    const anchor = cellIndex(0, 5);
    const cell = (x: number) => cellCenterPoint(frame, cellIndex(x, 5));
    expect(levelForPoint(frame, cell(3), anchor)).toBe(1);
    expect(levelForPoint(frame, cell(5), anchor)).toBe(2);
    expect(levelForPoint(frame, cell(11), anchor)).toBe(3);
    expect(levelForPoint(frame, frameToWorld(frame, -HALF - 3, 0), anchor)).toBeUndefined();
    expect(cellInReach(anchor, cellIndex(3, 5), 1)).toBe(true);
    expect(cellInReach(anchor, cellIndex(4, 5), 1)).toBe(false);
  });
});

describe.each(LAKE_IDS)('the aim held in reach at lake %i', (lakeId) => {
  const site = siteOf(lakeId);
  const limits = aimLimits(site);
  const anchor = castAnchor(site);
  const anchorPoint = cellCenterPoint(site.frame, anchor);
  const across = aimAt(site, frameToWorld(site.frame, 0, HALF - 1));
  const near = aimAt(site, cellCenterPoint(site.frame, anchor - 12));

  it('keeps an aim in reach as it is', () => {
    expect(clampToReach(site, limits, near, anchor, 1)).toEqual({ aim: near, pushed: false });
  });

  it('pulls an aim across the lake back to the edge of a short cable', () => {
    for (const level of [1, 2] as const) {
      const { aim, pushed } = clampToReach(site, limits, across, anchor, level);
      expect(pushed).toBe(true);
      const landed = landingPoint(site, aim);
      expect(pointInReach(site.frame, landed, anchor, level)).toBe(true);
      const cell = cellAtPoint(site.frame, landed.x, landed.z);
      expect(cell === undefined || cellInReach(anchor, cell, level)).toBe(true);
      // Pulled in along its own heading when it can be, so the marker does not jump sideways.
      expect(aim.heading).toBeCloseTo(across.heading, 6);
      expect(Math.hypot(landed.x - anchorPoint.x, landed.z - anchorPoint.z)).toBeLessThan(
        cableReachMeters(level) + LAKE_CELL_METERS,
      );
    }
  });

  it('lets the longest cable reach across the lake', () => {
    expect(clampToReach(site, limits, across, anchor, 3).pushed).toBe(false);
  });
});

describe('the edge of the reach on the water', () => {
  const frame = lakeFrame(1);

  it('draws nothing when the cable reaches the whole grid', () => {
    expect(reachArc(frame, cellIndex(0, 5), 3)).toEqual([]);
  });

  it('draws the circle around the anchor over the grid only', () => {
    const anchor = cellIndex(0, 5);
    const center = cellCenterPoint(frame, anchor);
    for (const level of [1, 2] as const) {
      const quads = reachArc(frame, anchor, level);
      expect(quads.length).toBeGreaterThan(10);
      const radius = cableReachMeters(level);
      for (const quad of quads) {
        const [innerA, , outerB] = quad;
        expect(Math.hypot(innerA.x - center.x, innerA.z - center.z)).toBeCloseTo(
          radius - REACH_EDGE_METERS / 2,
          6,
        );
        expect(Math.hypot(outerB.x - center.x, outerB.z - center.z)).toBeCloseTo(
          radius + REACH_EDGE_METERS / 2,
          6,
        );
        for (const corner of quad) {
          const local = worldToFrame(frame, corner.x, corner.z);
          expect(Math.abs(local.across)).toBeLessThanOrEqual(HALF + REACH_EDGE_METERS);
          expect(Math.abs(local.toward)).toBeLessThanOrEqual(HALF + REACH_EDGE_METERS);
        }
      }
    }
  });
});
