import { deepPullGameAbi } from '@deeppull/fhe-client';
import { encodeAbiParameters, encodeEventTopics, type TransactionReceipt } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import { scanAndReveal, type ScanSteps } from './scan.ts';
import { createTransactionMachine, type TransactionPhase } from './transaction-machine.ts';

type MinedLog = TransactionReceipt['logs'][number];

const HASH = `0x${'ab'.repeat(32)}` as const;
const PLAYER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const HANDLES = [`0x${'01'.repeat(32)}`, `0x${'02'.repeat(32)}`] as const;

function scannedReceipt(id: bigint): { logs: MinedLog[] } {
  const topics = encodeEventTopics({
    abi: deepPullGameAbi,
    eventName: 'Scanned',
    args: { player: PLAYER },
  });
  const data = encodeAbiParameters(
    [{ type: 'uint8' }, { type: 'uint16' }, { type: 'uint8' }, { type: 'uint256' }],
    [1, 13, 1, id],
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

function steps(overrides: Partial<ScanSteps> = {}): ScanSteps {
  return {
    send: vi.fn(() => Promise.resolve(HASH)),
    receipt: vi.fn(() => Promise.resolve(scannedReceipt(3n))),
    signalHandles: vi.fn(() => Promise.resolve(HANDLES)),
    decryptOwn: vi.fn(() => Promise.resolve([2n, 0n])),
    describeFailure: () => ({ code: 'Unknown', message: 'failed' }),
    retry: { attempts: 3, sleep: () => Promise.resolve() },
    ...overrides,
  };
}

describe('scanAndReveal', () => {
  it('scans, finds the new scan, and decrypts its signals in one batch', async () => {
    const machine = createTransactionMachine();
    const phases: TransactionPhase[] = [];
    machine.subscribe(() => phases.push(machine.getState().phase));
    const all = steps();
    const outcome = await scanAndReveal(machine, all);
    expect(outcome).toEqual({ ok: true, value: { scanId: 3n, signals: [2, 0] } });
    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'decrypting', 'done']);
    expect(all.signalHandles).toHaveBeenCalledWith(3n);
    expect(all.decryptOwn).toHaveBeenCalledTimes(1);
  });

  it('reads the scan again while the node returns it empty', async () => {
    const machine = createTransactionMachine();
    const reads: (readonly `0x${string}`[])[] = [[], HANDLES];
    const all = steps({ signalHandles: vi.fn(() => Promise.resolve(reads.shift() ?? HANDLES)) });
    expect(await scanAndReveal(machine, all)).toEqual({
      ok: true,
      value: { scanId: 3n, signals: [2, 0] },
    });
    expect(all.signalHandles).toHaveBeenCalledTimes(2);
  });

  it('fails without decrypting when the scan never becomes readable', async () => {
    const machine = createTransactionMachine();
    const all = steps({ signalHandles: vi.fn(() => Promise.resolve([])) });
    expect((await scanAndReveal(machine, all)).ok).toBe(false);
    expect(all.decryptOwn).not.toHaveBeenCalled();
  });

  it('fails when fewer signals come back than the window holds', async () => {
    const machine = createTransactionMachine();
    const all = steps({ decryptOwn: vi.fn(() => Promise.resolve([2n])) });
    expect((await scanAndReveal(machine, all)).ok).toBe(false);
  });

  it('decrypts nothing when the contract refuses the scan', async () => {
    const machine = createTransactionMachine();
    const all = steps({ send: vi.fn(() => Promise.reject(new Error('NoScanCharge'))) });
    expect((await scanAndReveal(machine, all)).ok).toBe(false);
    expect(all.decryptOwn).not.toHaveBeenCalled();
  });
});
