import { cellIndex } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { OwnScan } from '../state/record-book.ts';
import { RIPPLE_SECONDS, recentForeignCasts, type CastSighting } from './sightings.ts';
import { scanWindow, signalCells } from './signals.ts';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const RIVAL = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

function scan(id: bigint, centerCell: number, signals: number[], timestamp = 1_000): OwnScan {
  return { id, lakeId: 4, centerCell, radius: 1, timestamp, signals };
}

describe('scanWindow', () => {
  it('clips the window at the corner of the grid', () => {
    expect(scanWindow(0, 1)).toEqual([0, 1, 12, 13]);
    expect(scanWindow(143, 1)).toEqual([130, 131, 142, 143]);
  });

  it('reads a full 5 x 5 window row by row', () => {
    const window = scanWindow(cellIndex(5, 5), 2);
    expect(window).toHaveLength(25);
    expect(window.slice(0, 5)).toEqual([39, 40, 41, 42, 43]);
    expect(window.at(-1)).toBe(cellIndex(7, 7));
  });
});

describe('signalCells', () => {
  it('gives every cell of the window its signal in order', () => {
    const signals = signalCells([scan(0n, 0, [0, 1, 2, 0])], 4, []);
    expect([...signals.entries()].map(([cell, signal]) => [cell, signal.value])).toEqual([
      [0, 0],
      [1, 1],
      [12, 2],
      [13, 0],
    ]);
  });

  it('lets a later scan replace what an earlier one said', () => {
    const signals = signalCells(
      [scan(0n, 0, [0, 1, 2, 0]), scan(1n, 1, [2, 2, 2, 0, 0, 0], 2_000)],
      4,
      [],
    );
    expect(signals.get(0)?.value).toBe(2);
    expect(signals.get(0)?.at).toBe(2_000);
  });

  it('marks a signal stale once a cast hit its cell after the scan', () => {
    const casts: CastSighting[] = [{ lakeId: 4, cell: 12, at: 1_500, player: RIVAL }];
    const signals = signalCells([scan(0n, 0, [0, 1, 2, 0])], 4, casts);
    expect(signals.get(12)?.stale).toBe(true);
    expect(signals.get(13)?.stale).toBe(false);
  });

  it('marks a signal stale for a cast in the same second as the scan', () => {
    const casts: CastSighting[] = [{ lakeId: 4, cell: 12, at: 1_000, player: ME }];
    expect(signalCells([scan(0n, 0, [0, 1, 2, 0])], 4, casts).get(12)?.stale).toBe(true);
  });

  it('keeps a signal from before an earlier cast', () => {
    const casts: CastSighting[] = [{ lakeId: 4, cell: 12, at: 999, player: RIVAL }];
    expect(signalCells([scan(0n, 0, [0, 1, 2, 0])], 4, casts).get(12)?.stale).toBe(false);
  });
});

describe('recentForeignCasts', () => {
  it('shows the casts of other anglers of the last minute, newest first', () => {
    const casts: CastSighting[] = [
      { lakeId: 4, cell: 3, at: 1_000, player: RIVAL },
      { lakeId: 4, cell: 5, at: 1_050, player: RIVAL },
      { lakeId: 4, cell: 6, at: 1_055, player: ME.toLowerCase() },
      { lakeId: 3, cell: 7, at: 1_055, player: RIVAL },
    ];
    const now = 1_000 + RIPPLE_SECONDS;
    expect(recentForeignCasts(casts, 4, ME, now).map((cast) => cast.cell)).toEqual([5, 3]);
    expect(recentForeignCasts(casts, 4, ME, now + 1).map((cast) => cast.cell)).toEqual([5]);
  });
});
