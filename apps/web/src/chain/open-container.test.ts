import { describe, expect, it, vi } from 'vitest';

import { openAndReveal, type OpenSteps } from './open-container.ts';
import { createTransactionMachine, type TransactionPhase } from './transaction-machine.ts';

const HASH = `0x${'ab'.repeat(32)}` as const;
const CONTENT = `0x${'05'.repeat(32)}` as const;
const describeFailure = () => ({ code: 'Unknown', message: 'failed' });

function steps(overrides: Partial<OpenSteps> = {}): OpenSteps {
  return {
    send: vi.fn(() => Promise.resolve(HASH)),
    confirm: vi.fn(() => Promise.resolve()),
    contentHandle: vi.fn(() => Promise.resolve(CONTENT)),
    decryptOwn: vi.fn(() => Promise.resolve([116n])),
    describeFailure,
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

  it('reads nothing when the contract refuses the opening', async () => {
    const machine = createTransactionMachine();
    const all = steps({ send: vi.fn(() => Promise.reject(new Error('RecordSold'))) });
    const outcome = await openAndReveal(machine, all);
    expect(outcome.ok).toBe(false);
    expect(all.contentHandle).not.toHaveBeenCalled();
  });

  it('fails when the content cannot be decrypted', async () => {
    const machine = createTransactionMachine();
    const all = steps({ decryptOwn: vi.fn(() => Promise.resolve([])) });
    expect((await openAndReveal(machine, all)).ok).toBe(false);
  });
});
