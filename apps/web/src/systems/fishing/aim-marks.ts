import { GRID_SIZE, isLevel, withinCableReach } from '@deeppull/game-data';

import type { CellKnowledge } from '../../knowledge/cell-knowledge.ts';

/**
 * The quiet marks on the water near the aim (PRD 13.2, the lake's cell overlay): only the cells
 * around the marker show, fading out with their distance from it, so the lake reads as water and
 * not as a board. Each cell shows one mark, the most useful one: a treasure map's find, a stuck
 * object, a detector signal, or a cell the cable does not reach from where the angler stands.
 * Pure; the rig draws the result.
 */

/** How many cells either side of the aimed cell show. */
export const MARK_REACH = 2;

/** What one cell near the aim shows. */
export type CellMark =
  | 'treasure'
  | 'stuck'
  | 'signalValuable'
  | 'signalMetal'
  | 'signalNothing'
  | 'outOfReach'
  | 'open'
  /** A cell a detector scan around the aimed cell would read. */
  | 'scan';

/** A cell near the aim, its mark, and how strongly it shows (1 at the aim, less around it). */
export interface MarkedCell {
  readonly cell: number;
  readonly mark: CellMark;
  readonly strength: number;
  /** True for the cell under the marker. */
  readonly aimed: boolean;
}

/** What the marks read. */
export interface MarkFacts {
  readonly knowledge: ReadonlyMap<number, CellKnowledge>;
  readonly cableLevel: number;
  /** The shore cell the angler casts from (ADR 0016); undefined until the rig knows it. */
  readonly anchorCell: number | undefined;
}

/** The mark of one cell. */
export function cellMark(cell: number, facts: MarkFacts): CellMark {
  const known = facts.knowledge.get(cell);
  if (known?.treasure !== undefined) return 'treasure';
  if (known?.stuck !== undefined && !known.stuck.stale) return 'stuck';
  if (known?.signal !== undefined && !known.signal.stale) {
    if (known.signal.value >= 2) return 'signalValuable';
    return known.signal.value === 1 ? 'signalMetal' : 'signalNothing';
  }
  const cable = isLevel(facts.cableLevel) ? facts.cableLevel : 1;
  if (facts.anchorCell !== undefined && !withinCableReach(facts.anchorCell, cell, cable)) {
    return 'outOfReach';
  }
  return 'open';
}

/** The cells around the aimed cell with their marks; none off the grid. */
export function marksAround(aimed: number | undefined, facts: MarkFacts): MarkedCell[] {
  if (aimed === undefined) return [];
  const column = aimed % GRID_SIZE;
  const row = Math.floor(aimed / GRID_SIZE);
  const marks: MarkedCell[] = [];
  for (let dr = -MARK_REACH; dr <= MARK_REACH; dr += 1) {
    for (let dc = -MARK_REACH; dc <= MARK_REACH; dc += 1) {
      const c = column + dc;
      const r = row + dr;
      if (c < 0 || c >= GRID_SIZE || r < 0 || r >= GRID_SIZE) continue;
      const cell = r * GRID_SIZE + c;
      const away = Math.max(Math.abs(dc), Math.abs(dr));
      marks.push({
        cell,
        mark: cellMark(cell, facts),
        strength: away === 0 ? 1 : 1 - away / (MARK_REACH + 1),
        aimed: away === 0,
      });
    }
  }
  return marks;
}

/**
 * The marks of the cells a scan would read (`scanWindow`), over the marks near the aim: a cell in
 * both shows as part of the scan.
 */
export function withScanWindow(
  marks: readonly MarkedCell[],
  window: readonly number[],
  aimed: number | undefined,
): MarkedCell[] {
  if (window.length === 0) return [...marks];
  const scanned = new Set(window);
  const kept = marks.filter((mark) => !scanned.has(mark.cell));
  for (const cell of window) {
    kept.push({ cell, mark: 'scan', strength: 1, aimed: cell === aimed });
  }
  return kept;
}
