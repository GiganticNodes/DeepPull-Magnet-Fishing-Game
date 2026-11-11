import { EMPTY_HANDLE, deepPullGameAbi, type PublicValuesProof } from '@deeppull/fhe-client';
import { encodeAbiParameters, encodeEventTopics, type Hex, type TransactionReceipt } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import { MissingEventError } from './events.ts';
import {
  publishScores,
  recordHandles,
  recordVerdict,
  revealNextBatch,
  revealScores,
  revealedValues,
  sellerHandles,
  verifyOnChain,
  type RecordRevealSteps,
  type RevealState,
  type ScoreSteps,
  type VerifySteps,
} from './reveal.ts';
import { createTransactionMachine, type TransactionPhase } from './transaction-machine.ts';

const GAME = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const PLAYER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const HASH = `0x${'ab'.repeat(32)}` as const;

/** A handle that is not empty. */
function handle(byte: string): Hex {
  return `0x${byte.repeat(32)}`;
}

const PROOF: PublicValuesProof = {
  values: [250n, 400n],
  abiEncodedCleartexts: '0x0102',
  decryptionProof: '0x0304',
};

const REVEALED: RevealState = { scoresRevealed: true, scoresPublished: false };
const PUBLISHED: RevealState = { scoresRevealed: true, scoresPublished: true };

/** An error as viem reports a contract revert. */
function revert(errorName: string): Error {
  return Object.assign(new Error('reverted'), {
    name: 'ContractFunctionRevertedError',
    data: { errorName },
  });
}

function describeFailure(error: unknown) {
  const data = (error as { data?: { errorName?: string } }).data;
  return { code: data?.errorName ?? 'Unknown', message: 'failed' };
}

function watch() {
  const machine = createTransactionMachine();
  const phases: TransactionPhase[] = [];
  machine.subscribe(() => phases.push(machine.getState().phase));
  return { machine, phases };
}

/** Steps of a score reveal that all succeed. Tests replace single ones. */
function scoreSteps(overrides: Partial<ScoreSteps> = {}): ScoreSteps {
  return {
    reveal: vi.fn(() => Promise.resolve(HASH)),
    confirm: vi.fn(() => Promise.resolve()),
    readState: vi.fn(() => Promise.resolve(REVEALED)),
    // Registration order: the second player never sold.
    earningsHandles: vi.fn(() => Promise.resolve([handle('a1'), EMPTY_HANDLE, handle('c3')])),
    prove: vi.fn(() => Promise.resolve(PROOF)),
    publish: vi.fn(() => Promise.resolve()),
    describeFailure,
    ...overrides,
  };
}

describe('sellerHandles', () => {
  it('keeps the handles of the players who sold, in registration order', () => {
    expect(sellerHandles([EMPTY_HANDLE, handle('a1'), EMPTY_HANDLE, handle('c3')])).toEqual([
      handle('a1'),
      handle('c3'),
    ]);
    expect(sellerHandles([EMPTY_HANDLE])).toEqual([]);
  });
});

describe('revealScores', () => {
  it('reveals, proves the earnings of the sellers, and publishes as one action', async () => {
    const { machine, phases } = watch();
    const all = scoreSteps();
    const outcome = await revealScores(machine, all);
    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'decrypting', 'done']);
    expect(machine.getState().action).toBe('scores');
    expect(all.prove).toHaveBeenCalledWith([handle('a1'), handle('c3')]);
    expect(all.publish).toHaveBeenCalledWith('0x0102', '0x0304');
  });

  it('publishes zeros without a proof when nobody sold', async () => {
    const { machine } = watch();
    const all = scoreSteps({
      earningsHandles: vi.fn(() => Promise.resolve([EMPTY_HANDLE, EMPTY_HANDLE])),
    });
    const outcome = await revealScores(machine, all);
    expect(outcome.ok).toBe(true);
    expect(all.prove).not.toHaveBeenCalled();
    expect(all.publish).toHaveBeenCalledWith('0x', '0x');
  });

  it('counts a publication that somebody else sent first as done', async () => {
    const { machine } = watch();
    const all = scoreSteps({
      publish: vi.fn(() => Promise.reject(revert('ScoresAlreadyPublished'))),
    });
    const outcome = await revealScores(machine, all);
    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(machine.getState().phase).toBe('done');
  });

  it('counts a publication that lost a race on chain as done once the state says so', async () => {
    const { machine } = watch();
    const readState = vi
      .fn<() => Promise<RevealState>>()
      .mockResolvedValueOnce(REVEALED)
      .mockResolvedValueOnce(PUBLISHED);
    const all = scoreSteps({
      readState,
      publish: vi.fn(() => Promise.reject(new Error('The transaction was mined and reverted.'))),
    });
    expect(await revealScores(machine, all)).toEqual({ ok: true, value: undefined });
  });

  it('fails on any other error of the publication', async () => {
    const { machine } = watch();
    const all = scoreSteps({
      publish: vi.fn(() => Promise.reject(revert('InvalidKMSSignatures'))),
    });
    const outcome = await revealScores(machine, all);
    expect(outcome).toEqual({
      ok: false,
      failure: { code: 'InvalidKMSSignatures', message: 'failed' },
    });
  });

  it('fails when the earnings cannot be decrypted: the scores stay revealed on chain', async () => {
    const { machine, phases } = watch();
    const all = scoreSteps({ prove: vi.fn(() => Promise.reject(new Error('relayer down'))) });
    const outcome = await revealScores(machine, all);
    expect(outcome.ok).toBe(false);
    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'decrypting', 'failed']);
    expect(all.publish).not.toHaveBeenCalled();
  });

  it('stops before proving when somebody published while the reveal was mined', async () => {
    const { machine } = watch();
    const all = scoreSteps({ readState: vi.fn(() => Promise.resolve(PUBLISHED)) });
    expect(await revealScores(machine, all)).toEqual({ ok: true, value: undefined });
    expect(all.prove).not.toHaveBeenCalled();
    expect(all.publish).not.toHaveBeenCalled();
  });

  it('goes on with the publication when somebody else revealed the scores first', async () => {
    const { machine, phases } = watch();
    const all = scoreSteps({
      reveal: vi.fn(() => Promise.reject(revert('ScoresAlreadyRevealed'))),
    });
    const outcome = await revealScores(machine, all);
    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(phases.slice(-4)).toEqual(['preparing', 'confirmed', 'decrypting', 'done']);
    expect(all.publish).toHaveBeenCalledTimes(1);
  });

  it('stops at any other refusal of the reveal', async () => {
    const { machine } = watch();
    const all = scoreSteps({ reveal: vi.fn(() => Promise.reject(revert('SeasonNotOver'))) });
    const outcome = await revealScores(machine, all);
    expect(outcome).toEqual({ ok: false, failure: { code: 'SeasonNotOver', message: 'failed' } });
    expect(all.readState).not.toHaveBeenCalled();
    expect(all.publish).not.toHaveBeenCalled();
  });
});

describe('publishScores', () => {
  it('publishes the scores of an earlier reveal without revealing again', async () => {
    const { machine, phases } = watch();
    const all = scoreSteps();
    const outcome = await publishScores(machine, all);
    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(phases).toEqual(['preparing', 'confirmed', 'decrypting', 'done']);
    expect(all.reveal).not.toHaveBeenCalled();
    expect(all.publish).toHaveBeenCalledTimes(1);
  });

  it('counts a publication that somebody else sent first as done', async () => {
    const { machine } = watch();
    const all = scoreSteps({
      publish: vi.fn(() => Promise.reject(revert('ScoresAlreadyPublished'))),
    });
    expect(await publishScores(machine, all)).toEqual({ ok: true, value: undefined });
  });
});

/** Steps of a record reveal that all succeed. */
function batchSteps(overrides: Partial<RecordRevealSteps> = {}): RecordRevealSteps {
  return {
    readRevealed: vi.fn(() => Promise.resolve(12n)),
    send: vi.fn(() => Promise.resolve(HASH)),
    confirm: vi.fn(() => Promise.resolve()),
    describeFailure,
    ...overrides,
  };
}

describe('revealNextBatch', () => {
  it('reveals from the count already revealed, at most 40 records', async () => {
    const { machine, phases } = watch();
    const all = batchSteps();
    const outcome = await revealNextBatch(machine, all);
    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'done']);
    expect(machine.getState().action).toBe('records');
    expect(all.send).toHaveBeenCalledWith(12n, 40);
  });

  it('reads the progress again when somebody else revealed records first', async () => {
    const { machine } = watch();
    const readRevealed = vi
      .fn<() => Promise<bigint>>()
      .mockResolvedValueOnce(12n)
      .mockResolvedValueOnce(52n);
    const send = vi
      .fn<(fromRecord: bigint, count: number) => Promise<`0x${string}`>>()
      .mockRejectedValueOnce(revert('RevealOutOfOrder'))
      .mockResolvedValueOnce(HASH);
    const outcome = await revealNextBatch(machine, batchSteps({ readRevealed, send }));
    expect(outcome.ok).toBe(true);
    expect(send.mock.calls).toEqual([
      [12n, 40],
      [52n, 40],
    ]);
  });

  it('gives up after three races in a row', async () => {
    const { machine } = watch();
    const send = vi.fn(() => Promise.reject(revert('RevealOutOfOrder')));
    const outcome = await revealNextBatch(machine, batchSteps({ send }));
    expect(outcome).toEqual({
      ok: false,
      failure: { code: 'RevealOutOfOrder', message: 'failed' },
    });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('lets the contract say that nothing is left to reveal', async () => {
    const { machine } = watch();
    const send = vi.fn(() => Promise.reject(revert('NothingToReveal')));
    const outcome = await revealNextBatch(machine, batchSteps({ send }));
    expect(outcome).toEqual({ ok: false, failure: { code: 'NothingToReveal', message: 'failed' } });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

type MinedLog = TransactionReceipt['logs'][number];

function verifiedLog(recordId: bigint, consistent: boolean): MinedLog {
  const topics = encodeEventTopics({
    abi: deepPullGameAbi,
    eventName: 'RecordVerified',
    args: { player: PLAYER },
  });
  return {
    address: GAME,
    blockHash: `0x${'11'.repeat(32)}`,
    blockNumber: 12n,
    data: encodeAbiParameters([{ type: 'uint256' }, { type: 'bool' }], [recordId, consistent]),
    logIndex: 0,
    transactionHash: `0x${'22'.repeat(32)}`,
    transactionIndex: 0,
    removed: false,
    topics: topics as MinedLog['topics'],
  };
}

describe('recordVerdict', () => {
  it('reads the verdict of the RecordVerified event', () => {
    expect(recordVerdict({ logs: [verifiedLog(3n, true)] })).toBe(true);
    expect(recordVerdict({ logs: [verifiedLog(3n, false)] })).toBe(false);
  });

  it('fails when the transaction verified nothing', () => {
    expect(() => recordVerdict({ logs: [] })).toThrow(MissingEventError);
  });
});

const RAW = {
  roll: handle('01'),
  result: handle('02'),
  outcome: handle('03'),
  contentCode: handle('04'),
};

describe('recordHandles', () => {
  it('lists roll, result, and outcome, and the content only when the record was opened', () => {
    expect(recordHandles({ ...RAW, opened: false })).toEqual([RAW.roll, RAW.result, RAW.outcome]);
    expect(recordHandles({ ...RAW, opened: true })).toEqual([
      RAW.roll,
      RAW.result,
      RAW.outcome,
      RAW.contentCode,
    ]);
  });
});

describe('revealedValues', () => {
  it('reads the values in the order of the handles', () => {
    expect(revealedValues(false, [513n, 1n, 77n])).toEqual({
      roll: 513,
      result: 1,
      outcome: 77n,
      content: undefined,
    });
    expect(revealedValues(true, [513n, 1n, 77n, 101n])).toEqual({
      roll: 513,
      result: 1,
      outcome: 77n,
      content: 101,
    });
  });

  it('fails when a value is missing', () => {
    expect(() => revealedValues(true, [513n, 1n, 77n])).toThrow(RangeError);
    expect(() => revealedValues(false, [513n])).toThrow(RangeError);
  });
});

/** Steps of an on chain check that all succeed. */
function verifySteps(overrides: Partial<VerifySteps> = {}): VerifySteps {
  return {
    handles: vi.fn(() => Promise.resolve(recordHandles({ ...RAW, opened: true }))),
    prove: vi.fn(() => Promise.resolve(PROOF)),
    send: vi.fn(() => Promise.resolve(HASH)),
    receipt: vi.fn(() => Promise.resolve({ logs: [verifiedLog(3n, true)] })),
    describeFailure,
    ...overrides,
  };
}

describe('verifyOnChain', () => {
  it('proves the record, sends it to verifyRecord, and reads the verdict', async () => {
    const { machine, phases } = watch();
    const all = verifySteps();
    const outcome = await verifyOnChain(machine, all);
    expect(outcome).toEqual({ ok: true, value: true });
    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'done']);
    expect(machine.getState().action).toBe('verify');
    expect(all.prove).toHaveBeenCalledWith([RAW.roll, RAW.result, RAW.outcome, RAW.contentCode]);
    expect(all.send).toHaveBeenCalledWith('0x0102', '0x0304');
    expect(all.receipt).toHaveBeenCalledWith(HASH);
  });

  it('reports a record the contract finds inconsistent', async () => {
    const { machine } = watch();
    const all = verifySteps({
      receipt: vi.fn(() => Promise.resolve({ logs: [verifiedLog(3n, false)] })),
    });
    expect(await verifyOnChain(machine, all)).toEqual({ ok: true, value: false });
  });

  it('sends nothing when the record cannot be decrypted', async () => {
    const { machine } = watch();
    const all = verifySteps({ prove: vi.fn(() => Promise.reject(new Error('not revealed'))) });
    const outcome = await verifyOnChain(machine, all);
    expect(outcome.ok).toBe(false);
    expect(all.send).not.toHaveBeenCalled();
  });

  it('fails when the receipt holds no verdict', async () => {
    const { machine } = watch();
    const all = verifySteps({ receipt: vi.fn(() => Promise.resolve({ logs: [] })) });
    const outcome = await verifyOnChain(machine, all);
    expect(outcome.ok).toBe(false);
    expect(machine.getState().phase).toBe('failed');
  });
});
