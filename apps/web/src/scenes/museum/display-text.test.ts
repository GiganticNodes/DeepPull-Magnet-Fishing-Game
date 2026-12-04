import { describe, expect, it } from 'vitest';

import type { CuratorRow, ProgressRow } from '../../knowledge/museum.ts';
import { BOARD_ROWS } from '../../systems/museum/hall-displays.ts';
import {
  PLAQUE_ATLAS_COLUMNS,
  curatorLines,
  plaqueCell,
  plaqueLines,
  progressLines,
} from './display-text.ts';

const YOU = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';

function curatorRow(
  rank: number,
  player: `0x${string}`,
  points: number,
): CuratorRow<`0x${string}`> {
  return { rank, player, order: rank, points, registered: 1 };
}

describe('museum display text', () => {
  it('fills a board with its title and at most nine places', () => {
    const rows = Array.from({ length: 12 }, (_, index) =>
      curatorRow(index + 1, index === 1 ? YOU : OTHER, 1_500 - index),
    );
    const lines = curatorLines(rows, YOU);
    expect(lines).toHaveLength(BOARD_ROWS.length);
    expect(lines[0]).toEqual({ left: 'Curator board', right: 'Points', own: false });
    expect(lines[1]).toEqual({ left: '1. 0x2222...2222', right: '1,500', own: false });
    expect(lines[2]).toEqual({ left: '2. You', right: '1,499', own: true });
  });

  it('names the best vehicle on the Progress board', () => {
    const row: ProgressRow<`0x${string}`> = {
      rank: 1,
      player: OTHER,
      order: 0,
      vehicleClass: 1,
      magnetLevels: [1, 0, 0, 0],
      permits: 1,
      casts: 3,
    };
    const lines = progressLines(
      [row, { ...row, rank: 2, player: YOU, vehicleClass: undefined }],
      YOU,
    );
    expect(lines[0]?.left).toBe('Progress board');
    expect(lines[1]?.right).toBe('Starter car');
    expect(lines[2]).toEqual({ left: '2. You', right: '', own: true });
  });

  it('engraves the entry and its first finder on a plaque', () => {
    expect(plaqueLines({ name: 'Wrench', finder: YOU }, YOU)).toEqual([
      'Wrench',
      'First found by You',
    ]);
    expect(plaqueLines({ name: 'Wrench', finder: OTHER }, YOU)[1]).toBe(
      'First found by 0x2222...2222',
    );
  });

  it('gives each plaque its own field of the atlas', () => {
    const rows = 2;
    const first = plaqueCell(0, rows);
    expect(first).toEqual({ u0: 0, u1: 1 / PLAQUE_ATLAS_COLUMNS, v0: 0.5, v1: 1 });
    const second = plaqueCell(PLAQUE_ATLAS_COLUMNS + 1, rows);
    expect(second.u0).toBeCloseTo(1 / PLAQUE_ATLAS_COLUMNS, 6);
    expect(second.v0).toBe(0);
    expect(second.v1).toBe(0.5);
  });
});
