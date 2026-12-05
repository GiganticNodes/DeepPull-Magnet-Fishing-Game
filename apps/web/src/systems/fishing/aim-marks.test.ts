import { CELL_COOLDOWN_SECONDS, GRID_SIZE } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { CellKnowledge } from '../../knowledge/cell-knowledge.ts';
import { MARK_REACH, cellMark, marksAround, withScanWindow, type MarkFacts } from './aim-marks.ts';

const NOW = 50_000;

function facts(overrides: Partial<MarkFacts> = {}): MarkFacts {
  return { cooldowns: new Map(), knowledge: new Map(), cableLevel: 1, now: NOW, ...overrides };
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

  it('shows murk and the zones the cable does not reach', () => {
    const cooldowns = new Map([[0, NOW - 10]]);
    expect(cellMark(0, facts({ cooldowns }))).toBe('murky');
    expect(cellMark(0, facts({ cooldowns: new Map([[0, NOW - CELL_COOLDOWN_SECONDS]]) }))).toBe(
      'open',
    );
    expect(cellMark(5 * GRID_SIZE + 5, facts())).toBe('outOfReach');
    expect(cellMark(5 * GRID_SIZE + 5, facts({ cableLevel: 3 }))).toBe('open');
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
