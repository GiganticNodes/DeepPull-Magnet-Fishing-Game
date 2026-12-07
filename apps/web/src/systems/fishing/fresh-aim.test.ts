import { CELL_COUNT, LAKE_IDS, cellIndex, cellRing, cellZone } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { frameToWorld, lakeFrame } from '../locations/location-data.ts';
import { headingOf } from '../world-layout.ts';
import { aimLimits, aimedCell, landingPoint, restingAim, type AimSite } from './aim.ts';
import { castAnchor } from './cast-reach.ts';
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

/** Cable level 1 from the middle of the west bank. */
const CLEAR: WaterFacts = { cableLevel: 1, anchorCell: cellIndex(0, 5) };

describe('fresh water for the marker', () => {
  it('opens a cell on the grid that the cable reaches', () => {
    const shore = cellIndex(1, 5);
    const farBank = cellIndex(11, 5);
    expect(cellZone(shore)).toBe(0);
    expect(cellOpen(shore, CLEAR)).toBe(true);
    expect(cellOpen(cellIndex(3, 5), CLEAR)).toBe(true);
    expect(cellOpen(cellIndex(4, 5), CLEAR)).toBe(false);
    expect(cellOpen(farBank, CLEAR)).toBe(false);
    expect(cellOpen(farBank, { ...CLEAR, cableLevel: 3 })).toBe(true);
    expect(cellOpen(-1, CLEAR)).toBe(false);
    expect(cellOpen(CELL_COUNT, CLEAR)).toBe(false);
    expect(cellOpen(1.5, CLEAR)).toBe(false);
  });

  it('opens a cell again right after a cast at it (ADR 0015)', () => {
    const cell = cellIndex(1, 5);
    expect(cellZone(cell)).toBe(0);
    expect(cellOpen(cell, CLEAR)).toBe(true);
    expect(Object.keys(CLEAR)).toEqual(['cableLevel', 'anchorCell']);
  });

  for (const lakeId of LAKE_IDS) {
    describe(`at lake ${lakeId}`, () => {
      const site = siteOf(lakeId);
      const limits = aimLimits(site);
      const resting = restingAim(site);
      const restingCell = aimedCell(site, resting) ?? -1;
      const here: WaterFacts = { cableLevel: 1, anchorCell: castAnchor(site) };

      it('moves the resting aim off a closed cell to the nearest open one', () => {
        const open = (cell: number) => cell !== restingCell && cellOpen(cell, here);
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
        const fresh = openAimNear(site, limits, resting, (cell) => cellOpen(cell, here));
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
