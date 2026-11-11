import { describe, expect, it } from 'vitest';

import { tycoonBoard, type TycoonEntry } from './tycoon.ts';

const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const CAROL = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
const DAVE = '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65';

function entry(
  player: `0x${string}`,
  order: number,
  earnings: bigint,
  museumPoints: number,
): TycoonEntry {
  return { player, order, earnings, museumPoints };
}

describe('tycoonBoard', () => {
  it('ranks by final earnings, highest first', () => {
    const board = tycoonBoard([entry(ALICE, 0, 250n, 0), entry(BOB, 1, 400n, 0)]);
    expect(board.map((row) => [row.rank, row.player])).toEqual([
      [1, BOB],
      [2, ALICE],
    ]);
  });

  it('breaks a tie by museum points, then by the earlier registration', () => {
    const board = tycoonBoard([
      entry(ALICE, 0, 300n, 10),
      entry(BOB, 1, 300n, 40),
      entry(CAROL, 2, 300n, 10),
      entry(DAVE, 3, 900n, 0),
    ]);
    expect(board.map((row) => row.player)).toEqual([DAVE, BOB, ALICE, CAROL]);
    expect(board.map((row) => row.rank)).toEqual([1, 2, 3, 4]);
  });

  it('keeps an angler who never sold, with zero earnings, at the bottom', () => {
    const board = tycoonBoard([entry(ALICE, 0, 0n, 90), entry(BOB, 1, 1n, 0)]);
    expect(board.map((row) => [row.player, row.earnings])).toEqual([
      [BOB, 1n],
      [ALICE, 0n],
    ]);
  });

  it('compares earnings beyond the safe range of a number', () => {
    const big = 2n ** 60n;
    const board = tycoonBoard([entry(ALICE, 0, big, 0), entry(BOB, 1, big + 1n, 0)]);
    expect(board[0]?.player).toBe(BOB);
  });

  it('leaves its input in registration order', () => {
    const input = [entry(ALICE, 0, 1n, 0), entry(BOB, 1, 2n, 0)];
    tycoonBoard(input);
    expect(input.map((row) => row.player)).toEqual([ALICE, BOB]);
  });
});
