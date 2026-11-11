import { describe, expect, it, vi } from 'vitest';

import { openAndReveal, type OpenedRecord, type OpenSteps } from './open-container.ts';
import { createTransactionMachine, type TransactionPhase } from './transaction-machine.ts';

const HASH = `0x${'ab'.repeat(32)}` as const;
const CONTENT = `0x${'05'.repeat(32)}` as const;
const ZERO = `0x${'00'.repeat(32)}` as const;
const describeFailure = () => ({ code: 'Unknown', message: 'failed' });
const OPENED: OpenedRecord = { opened: true, contentCode: CONTENT };
const CLOSED: OpenedRecord = { opened: false, contentCode: ZERO };

function steps(overrides: Partial<OpenSteps> = {}): OpenSteps {
  return {
    send: vi.fn(() => Promise.resolve(HASH)),
    confirm: vi.fn(() => Promise.resolve()),
    readRecord: vi.fn(() => Promise.resolve(OPENED)),
    decryptOwn: vi.fn(() => Promise.resolve([116n])),
    describeFailure,
    retry: { attempts: 3, sleep: () => Promise.resolve() },
    ...overrides,
  };
}

describe('openAndReveal', () => {
  it('opens, reads the content handle after the transaction, and decrypts it', async () => {
    const machine = createTransactionMachine();
    const phases: TransactionPhase[] = [];
    machine.subscribe(() => phases.push(machine.getState().phase));
    const all = steps();
    const outcome = await openAndReveal(machine, all);
    expect(outcome).toEqual({ ok: true, value: 116 });
    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'decrypting', 'done']);
    expect(machine.getState().action).toBe('open');
    expect(all.decryptOwn).toHaveBeenCalledWith([CONTENT]);
  });

  it('reads the record again while the node still shows it closed', async () => {
    const machine = createTransactionMachine();
    const reads = [CLOSED, CLOSED, OPENED];
    const all = steps({ readRecord: vi.fn(() => Promise.resolve(reads.shift() ?? OPENED)) });
    expect(await openAndReveal(machine, all)).toEqual({ ok: true, value: 116 });
    expect(all.readRecord).toHaveBeenCalledTimes(3);
    expect(all.decryptOwn).toHaveBeenCalledWith([CONTENT]);
  });

  it('fails without decrypting when the record never shows the opening', async () => {
    const machine = createTransactionMachine();
    const all = steps({ readRecord: vi.fn(() => Promise.resolve(CLOSED)) });
    expect((await openAndReveal(machine, all)).ok).toBe(false);
    expect(all.decryptOwn).not.toHaveBeenCalled();
  });

  it('reads nothing when the contract refuses the opening', async () => {
    const machine = createTransactionMachine();
    const all = steps({ send: vi.fn(() => Promise.reject(new Error('RecordSold'))) });
    const outcome = await openAndReveal(machine, all);
    expect(outcome.ok).toBe(false);
    expect(all.readRecord).not.toHaveBeenCalled();
  });

  it('fails when the content cannot be decrypted', async () => {
    const machine = createTransactionMachine();
    const all = steps({ decryptOwn: vi.fn(() => Promise.resolve([])) });
    expect((await openAndReveal(machine, all)).ok).toBe(false);
  });

  it('fails when the decrypted value is no container content', async () => {
    const machine = createTransactionMachine();
    const all = steps({ decryptOwn: vi.fn(() => Promise.resolve([0n])) });
    expect((await openAndReveal(machine, all)).ok).toBe(false);
  });
});
