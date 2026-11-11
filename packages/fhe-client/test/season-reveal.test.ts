import { RECORD_REVEAL_BATCH_MAX } from '@deeppull/game-data';
import type { Hex } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import {
  EMPTY_HANDLE,
  REVEAL_RACE_ERROR,
  finishedElsewhere,
  planReveal,
  proveScores,
  refreshRecordStep,
  scoreStepDone,
  sellerHandles,
  type PublicValuesProof,
  type RecordRevealStep,
  type RevealSnapshot,
} from '../src/node.ts';

const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const CAROL = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';

function handle(byte: string): Hex {
  return `0x${byte.repeat(32)}`;
}

const NOTHING_REVEALED: RevealSnapshot = {
  scoresRevealed: false,
  scoresPublished: false,
  players: [
    { player: ALICE, records: 95n, revealed: 0n },
    { player: BOB, records: 3n, revealed: 0n },
    { player: CAROL, records: 0n, revealed: 0n },
  ],
};

describe('planReveal', () => {
  it('reveals the scores, publishes them, then every record in batches in registration order', () => {
    expect(planReveal(NOTHING_REVEALED)).toEqual([
      { kind: 'revealScores' },
      { kind: 'publishScores' },
      { kind: 'revealRecords', player: ALICE, fromRecord: 0n, count: 40 },
      { kind: 'revealRecords', player: ALICE, fromRecord: 40n, count: 40 },
      { kind: 'revealRecords', player: ALICE, fromRecord: 80n, count: 15 },
      { kind: 'revealRecords', player: BOB, fromRecord: 0n, count: 3 },
    ]);
  });

  it('uses the batch size of the contract', () => {
    expect(RECORD_REVEAL_BATCH_MAX).toBe(40);
  });

  it('plans only what is missing after an interruption', () => {
    const plan = planReveal({
      scoresRevealed: true,
      scoresPublished: false,
      players: [
        { player: ALICE, records: 95n, revealed: 40n },
        { player: BOB, records: 3n, revealed: 3n },
      ],
    });
    expect(plan).toEqual([
      { kind: 'publishScores' },
      { kind: 'revealRecords', player: ALICE, fromRecord: 40n, count: 40 },
      { kind: 'revealRecords', player: ALICE, fromRecord: 80n, count: 15 },
    ]);
  });

  it('continues a batch somebody else revealed in part', () => {
    const plan = planReveal({
      scoresRevealed: true,
      scoresPublished: true,
      players: [{ player: ALICE, records: 95n, revealed: 57n }],
    });
    expect(plan).toEqual([{ kind: 'revealRecords', player: ALICE, fromRecord: 57n, count: 38 }]);
  });

  it('is empty once everything is revealed', () => {
    expect(
      planReveal({
        scoresRevealed: true,
        scoresPublished: true,
        players: [
          { player: ALICE, records: 95n, revealed: 95n },
          { player: CAROL, records: 0n, revealed: 0n },
        ],
      }),
    ).toEqual([]);
    expect(planReveal({ scoresRevealed: true, scoresPublished: true, players: [] })).toEqual([]);
  });

  it('takes a smaller batch size', () => {
    const plan = planReveal(
      {
        scoresRevealed: true,
        scoresPublished: true,
        players: [{ player: BOB, records: 5n, revealed: 0n }],
      },
      2,
    );
    expect(plan.map((step) => (step.kind === 'revealRecords' ? step.count : 0))).toEqual([2, 2, 1]);
  });

  it('refuses a batch size the contract does not take', () => {
    expect(() => planReveal(NOTHING_REVEALED, 0)).toThrow(RangeError);
    expect(() => planReveal(NOTHING_REVEALED, RECORD_REVEAL_BATCH_MAX + 1)).toThrow(RangeError);
    expect(() => planReveal(NOTHING_REVEALED, 1.5)).toThrow(RangeError);
  });

  it('refuses a state the contract cannot be in', () => {
    expect(() => planReveal({ scoresRevealed: false, scoresPublished: true, players: [] })).toThrow(
      /before they are revealed/,
    );
    expect(() =>
      planReveal({
        scoresRevealed: true,
        scoresPublished: true,
        players: [{ player: ALICE, records: 2n, revealed: 3n }],
      }),
    ).toThrow(RangeError);
  });
});

describe('refreshRecordStep', () => {
  const step: RecordRevealStep = {
    kind: 'revealRecords',
    player: ALICE,
    fromRecord: 40n,
    count: 40,
  };

  it('keeps a batch nobody touched', () => {
    expect(refreshRecordStep(step, 40n)).toEqual(step);
  });

  it('starts after the part somebody else revealed', () => {
    expect(refreshRecordStep(step, 52n)).toEqual({ ...step, fromRecord: 52n, count: 28 });
  });

  it('drops a batch somebody else revealed in full', () => {
    expect(refreshRecordStep(step, 80n)).toBeUndefined();
    expect(refreshRecordStep(step, 95n)).toBeUndefined();
  });

  it('refuses a batch whose predecessor is missing', () => {
    expect(() => refreshRecordStep(step, 39n)).toThrow(/earlier batch is missing/);
  });
});

describe('score steps', () => {
  it('reads the state of the step', () => {
    const revealed = { scoresRevealed: true, scoresPublished: false };
    expect(scoreStepDone('revealScores', revealed)).toBe(true);
    expect(scoreStepDone('publishScores', revealed)).toBe(false);
    expect(scoreStepDone('publishScores', { scoresRevealed: true, scoresPublished: true })).toBe(
      true,
    );
  });

  it('knows the errors of a step somebody else finished', () => {
    expect(finishedElsewhere('revealScores', 'ScoresAlreadyRevealed')).toBe(true);
    expect(finishedElsewhere('publishScores', 'ScoresAlreadyPublished')).toBe(true);
    expect(finishedElsewhere('revealRecords', 'NothingToReveal')).toBe(true);
    expect(finishedElsewhere('revealRecords', REVEAL_RACE_ERROR)).toBe(false);
    expect(finishedElsewhere('publishScores', 'ScoresAlreadyRevealed')).toBe(false);
    expect(finishedElsewhere('revealScores', undefined)).toBe(false);
  });
});

describe('proveScores', () => {
  const PROOF: PublicValuesProof = {
    values: [250n, 400n],
    abiEncodedCleartexts: '0x0102',
    decryptionProof: '0x0304',
  };

  it('leaves out the players who never sold, in registration order', async () => {
    const prove = vi.fn<(handles: readonly Hex[]) => Promise<PublicValuesProof>>(() =>
      Promise.resolve(PROOF),
    );
    const proof = await proveScores([handle('a1'), EMPTY_HANDLE, handle('b2')], prove);
    expect(prove).toHaveBeenCalledWith([handle('a1'), handle('b2')]);
    expect(proof).toEqual({
      sellers: 2,
      abiEncodedCleartexts: '0x0102',
      decryptionProof: '0x0304',
    });
  });

  it('decrypts nothing when nobody sold', async () => {
    const prove = vi.fn<(handles: readonly Hex[]) => Promise<PublicValuesProof>>();
    const proof = await proveScores([EMPTY_HANDLE, EMPTY_HANDLE], prove);
    expect(prove).not.toHaveBeenCalled();
    expect(proof).toEqual({ sellers: 0, abiEncodedCleartexts: '0x', decryptionProof: '0x' });
  });

  it('keeps the handles of the sellers only', () => {
    expect(sellerHandles([EMPTY_HANDLE, handle('c3')])).toEqual([handle('c3')]);
  });
});
