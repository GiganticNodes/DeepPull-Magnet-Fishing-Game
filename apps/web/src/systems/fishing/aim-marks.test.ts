import { GRID_SIZE, cellIndex } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { CellKnowledge } from '../../knowledge/cell-knowledge.ts';
import { MARK_REACH, cellMark, marksAround, withScanWindow, type MarkFacts } from './aim-marks.ts';

/** A shore cell in the middle of the west bank. */
const WEST_BANK = cellIndex(0, 5);
/** A shore cell of the north bank, 3 cells from the corner: level 1 reaches cells 0 to 6. */
const NORTH_BANK = cellIndex(3, 0);

function facts(overrides: Partial<MarkFacts> = {}): MarkFacts {
  return { knowledge: new Map(), cableLevel: 1, anchorCell: NORTH_BANK, ...overrides };
}

const stuck: CellKnowledge = {
  stuck: {
    strain: 'heavy',
    bound: { aboveGrams: 1_000, atMostGrams: 5_000 },
    liftable: false,
    stale: false,
    at: 0,
  },
};

describe('the marks near the aim', () => {
  it('shows only the cells around the aim, strongest at it', () => {
    const middle = 5 * GRID_SIZE + 5;
    const marks = marksAround(middle, facts());
    expect(marks).toHaveLength((2 * MARK_REACH + 1) ** 2);
    expect(marks.find((mark) => mark.aimed)?.cell).toBe(middle);
    expect(marks.find((mark) => mark.aimed)?.strength).toBe(1);
    expect(
      Math.max(...marks.filter((mark) => !mark.aimed).map((mark) => mark.strength)),
    ).toBeLessThan(1);
    expect(marksAround(undefined, facts())).toEqual([]);
  });

  it('stops at the grid edges', () => {
    expect(marksAround(0, facts())).toHaveLength((MARK_REACH + 1) ** 2);
  });

  it('shows the most useful thing the player knows about a cell', () => {
    const knowledge = new Map<number, CellKnowledge>([
      [1, { ...stuck, treasure: { lakeId: 1, cell: 1, at: 0 } }],
      [2, stuck],
      [3, { signal: { value: 2, at: 0, stale: false } }],
      [4, { signal: { value: 1, at: 0, stale: false } }],
      [5, { signal: { value: 0, at: 0, stale: false } }],
      [6, { signal: { value: 2, at: 0, stale: true } }],
    ]);
    const known = facts({ knowledge });
    expect(cellMark(1, known)).toBe('treasure');
    expect(cellMark(2, known)).toBe('stuck');
    expect(cellMark(3, known)).toBe('signalValuable');
    expect(cellMark(4, known)).toBe('signalMetal');
    expect(cellMark(5, known)).toBe('signalNothing');
    expect(cellMark(6, known)).toBe('open');
  });

  it('shows the cells the cable does not reach from where the angler stands (ADR 0016)', () => {
    const west = (overrides: Partial<MarkFacts> = {}) =>
      facts({ anchorCell: WEST_BANK, ...overrides });
    expect(cellMark(cellIndex(3, 5), west())).toBe('open');
    expect(cellMark(cellIndex(4, 5), west())).toBe('outOfReach');
    expect(cellMark(cellIndex(5, 5), west({ cableLevel: 2 }))).toBe('open');
    expect(cellMark(cellIndex(11, 5), west({ cableLevel: 2 }))).toBe('outOfReach');
    expect(cellMark(cellIndex(11, 5), west({ cableLevel: 3 }))).toBe('open');
    // Walking the bank brings the far cells in reach.
    expect(cellMark(cellIndex(11, 5), facts({ anchorCell: cellIndex(11, 4) }))).toBe('open');
  });

  it('marks nothing out of reach before the anchor is known, and no murk after a cast', () => {
    expect(cellMark(0, facts())).toBe('open');
    expect(cellMark(5 * GRID_SIZE + 5, facts({ anchorCell: undefined }))).toBe('open');
  });

  it('lights the cells a scan would read over the other marks', () => {
    const marks = withScanWindow(marksAround(26, facts()), [26, 27, 100], 26);
    expect(marks.filter((mark) => mark.mark === 'scan').map((mark) => mark.cell)).toEqual([
      26, 27, 100,
    ]);
    expect(marks.filter((mark) => mark.cell === 26)).toHaveLength(1);
    expect(withScanWindow([], [], undefined)).toEqual([]);
  });
});
