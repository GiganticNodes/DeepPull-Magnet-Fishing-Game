import { GRID_SIZE } from '@deeppull/game-data';

import type { OwnScan } from '../state/record-book.ts';
import { castSince, type CastSighting } from './sightings.ts';

/** A detector signal of a cell: 0 nothing, 1 metal, 2 valuable (PRD 8.9). */
export interface SignalKnowledge {
  readonly value: number;
  /** When the scan read it. */
  readonly at: number;
  /** True when a cast hit the cell after the scan: the signal may no longer hold. */
  readonly stale: boolean;
}

/**
 * The cells a scan reads, row by row over the window, clipped at the grid edge: the order of
 * the signals in a scan record.
 */
export function scanWindow(centerCell: number, radius: number): number[] {
  const x = centerCell % GRID_SIZE;
  const y = Math.floor(centerCell / GRID_SIZE);
  const cells: number[] = [];
  for (let row = Math.max(0, y - radius); row <= Math.min(GRID_SIZE - 1, y + radius); row += 1) {
    for (
      let column = Math.max(0, x - radius);
      column <= Math.min(GRID_SIZE - 1, x + radius);
      column += 1
    ) {
      cells.push(row * GRID_SIZE + column);
    }
  }
  return cells;
}

/**
 * The latest signal of every scanned cell of a lake.
 *
 * @param casts Everything that can change a cell of this lake: the player's own casts on a
 *   private lake, everybody's on the shared one, and the player's treasure map uses.
 */
export function signalCells(
  scans: readonly OwnScan[],
  lakeId: number,
  casts: readonly CastSighting[],
): Map<number, SignalKnowledge> {
  const signals = new Map<number, SignalKnowledge>();
  for (const scan of scans) {
    if (scan.lakeId !== lakeId) continue;
    scanWindow(scan.centerCell, scan.radius).forEach((cell, index) => {
      const value = scan.signals[index];
      if (value === undefined) return;
      signals.set(cell, {
        value,
        at: scan.timestamp,
        stale: castSince(casts, lakeId, cell, scan.timestamp),
      });
    });
  }
  return signals;
}
