import { CELL_COUNT, ZONES, cellRing, cellZone, LAKE_IDS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { frameToWorld, lakeFrame } from '../locations/location-data.ts';
import { headingOf } from '../world-layout.ts';
import { aimLimits, aimedCell, landingPoint, restingAim, type AimSite } from './aim.ts';
import { cellOpen, openAimNear, type WaterFacts } from './fresh-aim.ts';

/** A stance on the near bank of a lake, facing the middle of its grid. */
function siteOf(lakeId: (typeof LAKE_IDS)[number]): AimSite {
  const frame = lakeFrame(lakeId);
  const at = frameToWorld(frame, 0, -20);
  return {
    frame,
    stance: { x: at.x, z: at.z, heading: headingOf(frame.origin.x - at.x, frame.origin.z - at.z) },
  };
}

const CLEAR: WaterFacts = { cableLevel: 1 };

describe('fresh water for the marker', () => {
  it('opens a cell on the grid that the cable reaches', () => {
    const shore = [...Array(CELL_COUNT).keys()].find((cell) => cellZone(cell) === 0) ?? -1;
    const deep = [...Array(CELL_COUNT).keys()].find(
      (cell) => ZONES[cellZone(cell)].cableLevel === 3,
    );
    expect(cellOpen(shore, CLEAR)).toBe(true);
    expect(cellOpen(deep ?? -1, CLEAR)).toBe(false);
    expect(cellOpen(deep ?? -1, { ...CLEAR, cableLevel: 3 })).toBe(true);
    expect(cellOpen(-1, CLEAR)).toBe(false);
    expect(cellOpen(CELL_COUNT, CLEAR)).toBe(false);
    expect(cellOpen(1.5, CLEAR)).toBe(false);
  });

  it('opens a cell again right after a cast at it (ADR 0015)', () => {
    const cell = 13;
    expect(cellZone(cell)).toBe(0);
    expect(cellOpen(cell, CLEAR)).toBe(true);
    expect(Object.keys(CLEAR)).toEqual(['cableLevel']);
  });

  for (const lakeId of LAKE_IDS) {
    describe(`at lake ${lakeId}`, () => {
      const site = siteOf(lakeId);
      const limits = aimLimits(site);
      const resting = restingAim(site);
      const restingCell = aimedCell(site, resting) ?? -1;

      it('moves the resting aim off a closed cell to the nearest open one', () => {
        const open = (cell: number) => cell !== restingCell && cellOpen(cell, CLEAR);
        const fresh = openAimNear(site, limits, resting, open);
        expect(fresh).toBeDefined();
        const cell = aimedCell(site, fresh ?? resting) ?? -1;
        expect(cell).not.toBe(restingCell);
        expect(open(cell)).toBe(true);
        // A neighbour of the old cell: the marker moves a little, not across the lake.
        const from = landingPoint(site, resting);
        const to = landingPoint(site, fresh ?? resting);
        expect(Math.hypot(to.x - from.x, to.z - from.z)).toBeLessThan(6);
        expect(cellRing(cell)).toBeGreaterThan(0);
      });

      it('stays where it is when its cell is open', () => {
        const fresh = openAimNear(site, limits, resting, (cell) => cellOpen(cell, CLEAR));
        expect(aimedCell(site, fresh ?? resting)).toBe(restingCell);
      });

      it('finds nothing when no cell can take a throw', () => {
        expect(openAimNear(site, limits, resting, () => false)).toBeUndefined();
      });

      it('takes a cell against the bank only when nothing else is open', () => {
        const bank = (cell: number) => cellRing(cell) === 0;
        const fresh = openAimNear(site, limits, resting, bank);
        expect(fresh).toBeDefined();
        expect(cellRing(aimedCell(site, fresh ?? resting) ?? -1)).toBe(0);
      });
    });
  }
});
