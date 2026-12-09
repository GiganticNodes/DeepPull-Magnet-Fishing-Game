import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CuratorRow, ProgressRow } from '../../knowledge/museum.ts';
import { BOARD_ROWS } from '../../systems/museum/hall-displays.ts';
import {
  PLAQUE_ATLAS_COLUMNS,
  curatorLines,
  paintPlaques,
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

describe('museum display painting', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'fonts');
  });

  it('paints again in the interface faces once they have loaded', async () => {
    // A 2D context that records the face of every line it fills.
    const filled: string[] = [];
    const context = {
      fillStyle: '',
      font: '',
      textAlign: '',
      textBaseline: '',
      clearRect: vi.fn(),
      measureText: () => ({ width: 10 }),
      fillText: () => {
        filled.push(context.font);
      },
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    // The faces download on the first request.
    let loaded = false;
    const load = vi.fn(() => {
      loaded = true;
      return Promise.resolve([]);
    });
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { check: () => loaded, load },
    });

    const canvas = paintPlaques([['Wrench', 'First found by You']]);
    const repainted = new Promise<void>((resolve) => {
      canvas.addEventListener('deeppull:repainted', () => {
        resolve();
      });
    });
    expect(filled).toHaveLength(2);
    await repainted;

    expect(load).toHaveBeenCalled();
    expect(context.clearRect).toHaveBeenCalledOnce();
    expect(filled).toHaveLength(4);
    expect(filled[2]).toContain('"Lilita One"');
    expect(filled[3]).toContain('"Fredoka"');
    expect(filled.join(' ')).not.toContain('Barlow');
  });
});
