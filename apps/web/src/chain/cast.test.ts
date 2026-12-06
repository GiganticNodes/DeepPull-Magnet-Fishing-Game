import { deepPullGameAbi } from '@deeppull/fhe-client';
import { CAST_RESULT, HOOKED_RESULT_FLAG, packOutcomeWord } from '@deeppull/game-data';
import { encodeAbiParameters, encodeEventTopics, zeroHash, type TransactionReceipt } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import { castAndReveal, type CastSteps } from './cast.ts';
import { createTransactionMachine, type TransactionPhase } from './transaction-machine.ts';

const HASH = `0x${'ab'.repeat(32)}` as const;
const RESULT_HANDLE = `0x${'01'.repeat(32)}` as const;
const OUTCOME_HANDLE = `0x${'02'.repeat(32)}` as const;
const PLAYER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

type MinedLog = TransactionReceipt['logs'][number];

/** The receipt of a cast that appended the given record. */
function receiptOf(recordId: bigint): { logs: MinedLog[] } {
  const topics = encodeEventTopics({
    abi: deepPullGameAbi,
    eventName: 'Cast',
    args: { player: PLAYER },
  });
  const data = encodeAbiParameters(
    [{ type: 'uint8' }, { type: 'uint16' }, { type: 'uint8' }, { type: 'uint256' }],
    [1, 0, 1, recordId],
  );
  return {
    logs: [
      {
        address: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
        blockHash: `0x${'11'.repeat(32)}`,
        blockNumber: 12n,
        data,
        logIndex: 0,
        transactionHash: HASH,
        transactionIndex: 0,
        removed: false,
        topics: topics as MinedLog['topics'],
      },
    ],
  };
}

const describeFailure = () => ({ code: 'Unknown', message: 'failed' });

/** Steps of a cast that caught Bottle Caps in record 9. Tests replace single ones. */
function steps(overrides: Partial<CastSteps> = {}): CastSteps {
  const bottleCaps = packOutcomeWord({ code: 1, grams: 50, value: 2 });
  return {
    send: vi.fn(() => Promise.resolve(HASH)),
    receipt: vi.fn(() => Promise.resolve(receiptOf(9n))),
    record: vi.fn(() =>
      Promise.resolve({ result: RESULT_HANDLE, outcome: OUTCOME_HANDLE, capacityGrams: 2_000 }),
    ),
    decryptOwn: vi.fn(() =>
      Promise.resolve([BigInt(CAST_RESULT.caught + HOOKED_RESULT_FLAG), bottleCaps]),
    ),
    bombKit: false,
    describeFailure,
    retry: { attempts: 3, sleep: () => Promise.resolve() },
    ...overrides,
  };
}

/** The record as a node returns it before it holds the cast. */
const EMPTY_RECORD = { result: zeroHash, outcome: zeroHash, capacityGrams: 0 };

describe('castAndReveal', () => {
  it('casts, finds the new record, and decrypts its result and outcome in one batch', async () => {
    const machine = createTransactionMachine();
    const phases: TransactionPhase[] = [];
    machine.subscribe(() => phases.push(machine.getState().phase));
    const all = steps();

    const outcome = await castAndReveal(machine, all);

    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'decrypting', 'done']);
    expect(machine.getState().action).toBe('cast');
    expect(all.record).toHaveBeenCalledWith(9n);
    expect(all.decryptOwn).toHaveBeenCalledTimes(1);
    expect(all.decryptOwn).toHaveBeenCalledWith([RESULT_HANDLE, OUTCOME_HANDLE]);
    expect(outcome).toMatchObject({
      ok: true,
      value: {
        recordId: 9n,
        view: { kind: 'caught', entry: { name: 'Bottle Caps' }, value: 2 },
        hooked: true,
      },
    });
  });

  it('tells a drifter from the object lying in the cell (ADR 0015)', async () => {
    const machine = createTransactionMachine();
    const bottleCaps = packOutcomeWord({ code: 1, grams: 50, value: 2 });
    const all = steps({
      decryptOwn: vi.fn(() => Promise.resolve([BigInt(CAST_RESULT.caught), bottleCaps])),
    });
    const outcome = await castAndReveal(machine, all);
    expect(outcome).toMatchObject({ ok: true, value: { view: { kind: 'caught' }, hooked: false } });
  });

  it('fails on a decrypted value that is no result code, without repeating it', async () => {
    const machine = createTransactionMachine();
    const all = steps({ decryptOwn: vi.fn(() => Promise.resolve([15n, 0n])) });
    const seen: unknown[] = [];
    const failure = (error: unknown) => {
      seen.push(error);
      return { code: 'Unknown', message: 'failed' };
    };
    const outcome = await castAndReveal(machine, { ...all, describeFailure: failure });
    expect(outcome.ok).toBe(false);
    expect(seen).toHaveLength(1);
    expect(String(seen[0])).not.toContain('15');
  });

  it('reads a stuck cast with the capacity of the record', async () => {
    const machine = createTransactionMachine();
    const all = steps({
      decryptOwn: vi.fn(() =>
        Promise.resolve([BigInt(CAST_RESULT.stuckAlmost + HOOKED_RESULT_FLAG), 0n]),
      ),
    });
    const outcome = await castAndReveal(machine, all);
    expect(outcome).toMatchObject({
      ok: true,
      value: {
        view: { kind: 'stuck', strain: 'almost', bound: { aboveGrams: 2_000, atMostGrams: 4_000 } },
        hooked: true,
      },
    });
  });

  it('defuses a lifted hazard for a player with the kit', async () => {
    const machine = createTransactionMachine();
    const grenade = packOutcomeWord({ code: 58, grams: 600, value: 15 });
    const all = steps({
      bombKit: true,
      decryptOwn: vi.fn(() => Promise.resolve([BigInt(CAST_RESULT.hazard), grenade])),
    });
    const outcome = await castAndReveal(machine, all);
    expect(outcome).toMatchObject({ ok: true, value: { view: { kind: 'hazard', defused: true } } });
  });

  it('fails before the transaction when the rules refuse the cast', async () => {
    const machine = createTransactionMachine();
    const all = steps({ send: vi.fn(() => Promise.reject(new Error('CastTooSoon'))) });
    const outcome = await castAndReveal(machine, all);
    expect(outcome.ok).toBe(false);
    expect(machine.getState().phase).toBe('failed');
    expect(all.receipt).not.toHaveBeenCalled();
    expect(all.decryptOwn).not.toHaveBeenCalled();
  });

  it('fails when the result cannot be decrypted', async () => {
    const machine = createTransactionMachine();
    const all = steps({ decryptOwn: vi.fn(() => Promise.reject(new Error('relayer down'))) });
    const outcome = await castAndReveal(machine, all);
    expect(outcome).toEqual({ ok: false, failure: { code: 'Unknown', message: 'failed' } });
    expect(machine.getState().phase).toBe('failed');
  });

  it('reads the record again while the node returns it empty', async () => {
    const machine = createTransactionMachine();
    const filled = { result: RESULT_HANDLE, outcome: OUTCOME_HANDLE, capacityGrams: 2_000 };
    const reads = [EMPTY_RECORD, filled];
    const all = steps({ record: vi.fn(() => Promise.resolve(reads.shift() ?? filled)) });
    expect((await castAndReveal(machine, all)).ok).toBe(true);
    expect(all.record).toHaveBeenCalledTimes(2);
    expect(all.decryptOwn).toHaveBeenCalledWith([RESULT_HANDLE, OUTCOME_HANDLE]);
  });

  it('never decrypts the zero handles of a record the node does not hold', async () => {
    const machine = createTransactionMachine();
    const all = steps({ record: vi.fn(() => Promise.resolve(EMPTY_RECORD)) });
    expect((await castAndReveal(machine, all)).ok).toBe(false);
    expect(all.decryptOwn).not.toHaveBeenCalled();
  });

  it('fails when the decryption hands back too few values', async () => {
    const machine = createTransactionMachine();
    const all = steps({ decryptOwn: vi.fn(() => Promise.resolve([1n])) });
    expect((await castAndReveal(machine, all)).ok).toBe(false);
  });
});
