import type { SignalKnowledge } from './signals.ts';
import type { StuckKnowledge } from './stuck.ts';
import type { TreasureCell } from './treasure.ts';

/** Everything the player privately knows about one cell. */
export interface CellKnowledge {
  readonly stuck?: StuckKnowledge;
  readonly signal?: SignalKnowledge;
  /** A Torn Treasure Map was used here: an Epic or Legendary item waits. */
  readonly treasure?: TreasureCell;
}

/** Joins the knowledge of one lake by cell. */
export function mergeKnowledge(
  stuck: ReadonlyMap<number, StuckKnowledge>,
  signals: ReadonlyMap<number, SignalKnowledge>,
  treasure: readonly TreasureCell[],
): Map<number, CellKnowledge> {
  const cells = new Map<number, CellKnowledge>();
  const update = (cell: number, part: CellKnowledge): void => {
    cells.set(cell, { ...cells.get(cell), ...part });
  };
  for (const [cell, knowledge] of stuck) update(cell, { stuck: knowledge });
  for (const [cell, knowledge] of signals) update(cell, { signal: knowledge });
  for (const mark of treasure) update(mark.cell, { treasure: mark });
  return cells;
}

/**
 * Marks the stuck objects and the signals of some cells stale: the cells changed, or may have,
 * in a way the knowledge does not show yet. Treasure marks are left alone: only an own cast
 * ends them.
 *
 * @param cells The cells to mark, or `'all'` when the changes cannot be placed.
 */
export function markStale(
  knowledge: ReadonlyMap<number, CellKnowledge>,
  cells: ReadonlySet<number> | 'all',
): Map<number, CellKnowledge> {
  const marked = new Map<number, CellKnowledge>();
  for (const [cell, known] of knowledge) {
    if (cells !== 'all' && !cells.has(cell)) {
      marked.set(cell, known);
      continue;
    }
    marked.set(cell, {
      ...known,
      ...(known.stuck === undefined ? {} : { stuck: { ...known.stuck, stale: true } }),
      ...(known.signal === undefined ? {} : { signal: { ...known.signal, stale: true } }),
    });
  }
  return marked;
}
