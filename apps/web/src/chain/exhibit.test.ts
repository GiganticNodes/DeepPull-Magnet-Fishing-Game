import { deepPullGameAbi, type PublicValuesProof } from '@deeppull/fhe-client';
import { lakebedEntryByCode, packOutcomeWord } from '@deeppull/game-data';
import { encodeAbiParameters, encodeEventTopics, type Hex, type TransactionReceipt } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import {
  exhibitRecord,
  exhibitedAward,
  proofHandles,
  resumeExhibit,
  type ExhibitSteps,
  type RecordExhibit,
} from './exhibit.ts';
import { createTransactionMachine, type TransactionPhase } from './transaction-machine.ts';

const HASH = `0x${'ab'.repeat(32)}` as const;
const OUTCOME: Hex = `0x${'0c'.repeat(32)}`;
const CONTENT: Hex = `0x${'0d'.repeat(32)}`;
const WRENCH = 16;
const TIN_COIN_BOX = 49;

function wordOf(code: number): bigint {
  const entry = lakebedEntryByCode(code);
  return packOutcomeWord({ code, grams: entry.grams, value: 0 });
}

/** A record whose reveal was requested before it was opened: the proof covers the outcome. */
const REQUESTED: RecordExhibit = { exhibitState: 1, outcome: OUTCOME, contentCode: CONTENT };
/** A record whose reveal was requested after it was opened: outcome and content. */
const WITH_CONTENT: RecordExhibit = { ...REQUESTED, exhibitState: 2 };

const ITEM_PROOF: PublicValuesProof = {
  values: [wordOf(WRENCH)],
  abiEncodedCleartexts: '0x01',
  decryptionProof: '0x02',
};
const CONTAINER_PROOF: PublicValuesProof = {
  values: [wordOf(TIN_COIN_BOX), 105n],
  abiEncodedCleartexts: '0x03',
  decryptionProof: '0x04',
};
const AWARD = { points: 4, firstDiscovery: true };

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

/** Steps that all succeed for record 7. Tests replace single ones. */
function steps(overrides: Partial<ExhibitSteps> = {}): ExhibitSteps {
  return {
    recordId: 7n,
    request: vi.fn(() => Promise.resolve(HASH)),
    confirm: vi.fn(() => Promise.resolve()),
    readRecord: vi.fn(() => Promise.resolve(REQUESTED)),
    prove: vi.fn(() => Promise.resolve(ITEM_PROOF)),
    finalize: vi.fn(() => Promise.resolve<typeof AWARD | undefined>(AWARD)),
    describeFailure,
    retry: { attempts: 3, sleep: () => Promise.resolve() },
    ...overrides,
  };
}

/** A read of the record that returns the given states in order, then the last one. */
function reads(...states: readonly RecordExhibit[]) {
  let index = 0;
  return vi.fn(() => {
    const state = states[Math.min(index, states.length - 1)];
    index += 1;
    return state === undefined ? Promise.reject(new Error('no state')) : Promise.resolve(state);
  });
}

function watch() {
  const machine = createTransactionMachine();
  const phases: TransactionPhase[] = [];
  machine.subscribe(() => phases.push(machine.getState().phase));
  return { machine, phases };
}

describe('proofHandles', () => {
  it('covers the outcome for state 1 and the outcome then the content for state 2', () => {
    expect(proofHandles(REQUESTED)).toEqual([OUTCOME]);
    expect(proofHandles(WITH_CONTENT)).toEqual([OUTCOME, CONTENT]);
  });

  it('covers nothing before a request and after the registration', () => {
    expect(proofHandles({ ...REQUESTED, exhibitState: 0 })).toBeUndefined();
    expect(proofHandles({ ...REQUESTED, exhibitState: 3 })).toBeUndefined();
  });
});

describe('exhibitRecord', () => {
  it('requests, proves, and finalizes as one action', async () => {
    const { machine, phases } = watch();
    const all = steps();
    const outcome = await exhibitRecord(machine, all);
    expect(outcome).toEqual({
      ok: true,
      value: { recordId: 7n, code: WRENCH, contentCode: 0, award: AWARD },
    });
    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'decrypting', 'done']);
    expect(machine.getState().action).toBe('exhibit');
    expect(all.prove).toHaveBeenCalledWith([OUTCOME]);
    expect(all.finalize).toHaveBeenCalledWith(ITEM_PROOF);
  });

  it('proves the content code with the outcome when the record was opened', async () => {
    const { machine } = watch();
    const all = steps({
      readRecord: vi.fn(() => Promise.resolve(WITH_CONTENT)),
      prove: vi.fn(() => Promise.resolve(CONTAINER_PROOF)),
    });
    const outcome = await exhibitRecord(machine, all);
    expect(outcome).toEqual({
      ok: true,
      value: { recordId: 7n, code: TIN_COIN_BOX, contentCode: 105, award: AWARD },
    });
    expect(all.prove).toHaveBeenCalledWith([OUTCOME, CONTENT]);
    expect(all.finalize).toHaveBeenCalledWith(CONTAINER_PROOF);
  });

  it('stops at a refused request without touching the rest', async () => {
    const { machine, phases } = watch();
    const all = steps({ request: vi.fn(() => Promise.reject(revert('AlreadyExhibited'))) });
    const outcome = await exhibitRecord(machine, all);
    expect(outcome).toEqual({
      ok: false,
      failure: { code: 'AlreadyExhibited', message: 'failed' },
    });
    expect(phases).toEqual(['preparing', 'failed']);
    expect(all.readRecord).not.toHaveBeenCalled();
    expect(all.finalize).not.toHaveBeenCalled();
  });

  it('fails when the values cannot be decrypted: the request stays on chain', async () => {
    const { machine, phases } = watch();
    const all = steps({ prove: vi.fn(() => Promise.reject(new Error('relayer down'))) });
    const outcome = await exhibitRecord(machine, all);
    expect(outcome.ok).toBe(false);
    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'decrypting', 'failed']);
    expect(all.finalize).not.toHaveBeenCalled();
  });

  it('counts a finalization that somebody else sent first as registered', async () => {
    const { machine } = watch();
    const all = steps({ finalize: vi.fn(() => Promise.reject(revert('ExhibitNotRequested'))) });
    const outcome = await exhibitRecord(machine, all);
    expect(outcome).toEqual({
      ok: true,
      value: { recordId: 7n, code: WRENCH, contentCode: 0, award: undefined },
    });
    expect(machine.getState().phase).toBe('done');
  });

  it('counts a finalization that reverted at mining as done when the record is registered', async () => {
    const { machine } = watch();
    const all = steps({
      readRecord: reads(REQUESTED, REQUESTED, { ...REQUESTED, exhibitState: 3 }),
      finalize: vi.fn(() => Promise.reject(new Error('The transaction reverted.'))),
    });
    const outcome = await exhibitRecord(machine, all);
    expect(outcome).toEqual({
      ok: true,
      value: { recordId: 7n, code: WRENCH, contentCode: 0, award: undefined },
    });
  });

  it('reads the record again while the node does not show the request yet', async () => {
    const { machine } = watch();
    const all = steps({ readRecord: reads({ ...REQUESTED, exhibitState: 0 }, REQUESTED) });
    const outcome = await exhibitRecord(machine, all);
    expect(outcome).toMatchObject({ ok: true, value: { code: WRENCH, award: AWARD } });
    expect(all.readRecord).toHaveBeenCalledTimes(2);
  });

  it('fails on any other error of the finalization', async () => {
    const { machine } = watch();
    const all = steps({ finalize: vi.fn(() => Promise.reject(revert('InvalidKMSSignatures'))) });
    const outcome = await exhibitRecord(machine, all);
    expect(outcome).toEqual({
      ok: false,
      failure: { code: 'InvalidKMSSignatures', message: 'failed' },
    });
  });

  it('is done with nothing to report when the record was registered in between', async () => {
    const { machine } = watch();
    const all = steps({
      readRecord: vi.fn(() => Promise.resolve({ ...REQUESTED, exhibitState: 3 })),
    });
    const outcome = await exhibitRecord(machine, all);
    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(all.prove).not.toHaveBeenCalled();
    expect(all.finalize).not.toHaveBeenCalled();
  });

  it('fails when the record shows no request: nothing is proven or sent', async () => {
    const { machine } = watch();
    const all = steps({
      readRecord: vi.fn(() => Promise.resolve({ ...REQUESTED, exhibitState: 0 })),
    });
    const outcome = await exhibitRecord(machine, all);
    expect(outcome.ok).toBe(false);
    expect(all.prove).not.toHaveBeenCalled();
    expect(all.finalize).not.toHaveBeenCalled();
  });
});

describe('resumeExhibit', () => {
  it('finishes a registration of an earlier visit without a new request', async () => {
    const { machine, phases } = watch();
    const all = steps({
      readRecord: vi.fn(() => Promise.resolve(WITH_CONTENT)),
      prove: vi.fn(() => Promise.resolve(CONTAINER_PROOF)),
    });
    const outcome = await resumeExhibit(machine, all);
    expect(outcome).toEqual({
      ok: true,
      value: { recordId: 7n, code: TIN_COIN_BOX, contentCode: 105, award: AWARD },
    });
    expect(phases).toEqual(['preparing', 'confirmed', 'decrypting', 'done']);
    expect(machine.getState().action).toBe('exhibit');
    expect(all.request).not.toHaveBeenCalled();
    expect(all.finalize).toHaveBeenCalledTimes(1);
  });

  it('counts a registration that somebody else finished as done', async () => {
    const { machine } = watch();
    const raced = steps({
      finalize: vi.fn(() => Promise.reject(revert('ExhibitNotRequested'))),
    });
    expect(await resumeExhibit(machine, raced)).toMatchObject({
      ok: true,
      value: { code: WRENCH, award: undefined },
    });

    const finished = steps({
      readRecord: vi.fn(() => Promise.resolve({ ...REQUESTED, exhibitState: 3 })),
    });
    expect(await resumeExhibit(machine, finished)).toEqual({ ok: true, value: undefined });
    expect(finished.finalize).not.toHaveBeenCalled();
  });

  it('fails with a reason when the finalization cannot be sent', async () => {
    const { machine } = watch();
    const all = steps({ finalize: vi.fn(() => Promise.reject(new Error('out of gas'))) });
    const outcome = await resumeExhibit(machine, all);
    expect(outcome).toEqual({ ok: false, failure: { code: 'Unknown', message: 'failed' } });
    expect(machine.getState().phase).toBe('failed');
  });
});

describe('exhibitedAward', () => {
  const GAME = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
  const PLAYER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
  type MinedLog = TransactionReceipt['logs'][number];

  function log(topics: readonly unknown[], data: Hex): MinedLog {
    return {
      address: GAME,
      blockHash: `0x${'11'.repeat(32)}`,
      blockNumber: 12n,
      data,
      logIndex: 0,
      transactionHash: `0x${'22'.repeat(32)}`,
      transactionIndex: 0,
      removed: false,
      topics: topics as MinedLog['topics'],
    };
  }

  function exhibitedLog(points: number, firstDiscovery: boolean): MinedLog {
    const topics = encodeEventTopics({
      abi: deepPullGameAbi,
      eventName: 'Exhibited',
      args: { player: PLAYER },
    });
    const data = encodeAbiParameters(
      [
        { type: 'uint256' },
        { type: 'uint8' },
        { type: 'uint8' },
        { type: 'uint32' },
        { type: 'bool' },
      ],
      [7n, WRENCH, 0, points, firstDiscovery],
    );
    return log(topics, data);
  }

  it('reads the points and the first discovery of the Exhibited event', () => {
    expect(exhibitedAward({ logs: [exhibitedLog(4, true)] })).toEqual({
      points: 4,
      firstDiscovery: true,
    });
    expect(exhibitedAward({ logs: [exhibitedLog(0, false)] })).toEqual({
      points: 0,
      firstDiscovery: false,
    });
  });

  it('reports nothing for a transaction without the event', () => {
    expect(exhibitedAward({ logs: [log([`0x${'ab'.repeat(32)}`], '0x')] })).toBeUndefined();
  });
});
