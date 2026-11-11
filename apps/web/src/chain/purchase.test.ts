import { describe, expect, it, vi } from 'vitest';

import {
  buy,
  resumePurchase,
  type PendingPurchase,
  type PurchaseProof,
  type PurchaseSteps,
} from './purchase.ts';
import { createTransactionMachine, type TransactionPhase } from './transaction-machine.ts';

const HASH = `0x${'ab'.repeat(32)}` as const;
const PENDING: PendingPurchase = {
  purchaseId: 4n,
  sku: 261,
  quantity: 1,
  okHandle: `0x${'cd'.repeat(32)}`,
};
const PAID: PurchaseProof = { flag: true, abiEncodedCleartexts: '0x01', decryptionProof: '0x02' };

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

/** Steps that all succeed. Tests replace single ones. */
function steps(overrides: Partial<PurchaseSteps> = {}): PurchaseSteps {
  return {
    request: vi.fn(() => Promise.resolve(HASH)),
    confirm: vi.fn(() => Promise.resolve()),
    readPending: vi.fn(() => Promise.resolve<PendingPurchase | undefined>(PENDING)),
    prove: vi.fn(() => Promise.resolve(PAID)),
    finalize: vi.fn(() => Promise.resolve()),
    describeFailure,
    ...overrides,
  };
}

function watch() {
  const machine = createTransactionMachine();
  const phases: TransactionPhase[] = [];
  machine.subscribe(() => phases.push(machine.getState().phase));
  return { machine, phases };
}

describe('buy', () => {
  it('requests, proves, and finalizes as one action', async () => {
    const { machine, phases } = watch();
    const all = steps();
    const outcome = await buy(machine, all);
    expect(outcome).toEqual({ ok: true, value: { sku: 261, quantity: 1, paid: true } });
    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'decrypting', 'done']);
    expect(machine.getState().action).toBe('purchase');
    expect(all.prove).toHaveBeenCalledWith(PENDING.okHandle);
    expect(all.finalize).toHaveBeenCalledWith(PENDING, PAID);
  });

  it('reports a purchase the balance did not cover, and still finalizes it', async () => {
    const { machine } = watch();
    const unpaid = { ...PAID, flag: false };
    const all = steps({ prove: vi.fn(() => Promise.resolve(unpaid)) });
    const outcome = await buy(machine, all);
    expect(outcome).toEqual({ ok: true, value: { sku: 261, quantity: 1, paid: false } });
    expect(all.finalize).toHaveBeenCalledWith(PENDING, unpaid);
  });

  it('stops at a refused request without touching the rest', async () => {
    const { machine, phases } = watch();
    const all = steps({ request: vi.fn(() => Promise.reject(revert('PrerequisiteMissing'))) });
    const outcome = await buy(machine, all);
    expect(outcome).toEqual({
      ok: false,
      failure: { code: 'PrerequisiteMissing', message: 'failed' },
    });
    expect(phases).toEqual(['preparing', 'failed']);
    expect(all.readPending).not.toHaveBeenCalled();
    expect(all.finalize).not.toHaveBeenCalled();
  });

  it('fails when the flag cannot be decrypted: the purchase stays pending on chain', async () => {
    const { machine, phases } = watch();
    const all = steps({ prove: vi.fn(() => Promise.reject(new Error('relayer down'))) });
    const outcome = await buy(machine, all);
    expect(outcome.ok).toBe(false);
    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'decrypting', 'failed']);
    expect(all.finalize).not.toHaveBeenCalled();
  });

  it('counts a finalization that somebody else sent first as settled', async () => {
    const { machine } = watch();
    const all = steps({ finalize: vi.fn(() => Promise.reject(revert('NoSuchPurchase'))) });
    const outcome = await buy(machine, all);
    expect(outcome).toEqual({ ok: true, value: { sku: 261, quantity: 1, paid: true } });
    expect(machine.getState().phase).toBe('done');
  });

  it('fails on any other error of the finalization', async () => {
    const { machine } = watch();
    const all = steps({ finalize: vi.fn(() => Promise.reject(revert('GamePaused'))) });
    const outcome = await buy(machine, all);
    expect(outcome).toEqual({ ok: false, failure: { code: 'GamePaused', message: 'failed' } });
  });

  it('is done with nothing to report when the purchase was settled in between', async () => {
    const { machine } = watch();
    const all = steps({ readPending: vi.fn(() => Promise.resolve(undefined)) });
    const outcome = await buy(machine, all);
    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(all.prove).not.toHaveBeenCalled();
  });
});

describe('resumePurchase', () => {
  it('finishes a purchase of an earlier visit without a new request', async () => {
    const { machine, phases } = watch();
    const all = steps();
    const outcome = await resumePurchase(machine, all);
    expect(outcome).toEqual({ ok: true, value: { sku: 261, quantity: 1, paid: true } });
    expect(phases).toEqual(['preparing', 'confirmed', 'decrypting', 'done']);
    expect(all.request).not.toHaveBeenCalled();
    expect(all.finalize).toHaveBeenCalledTimes(1);
  });

  it('fails with a reason when the finalization cannot be sent', async () => {
    const { machine } = watch();
    const all = steps({ finalize: vi.fn(() => Promise.reject(new Error('out of gas'))) });
    const outcome = await resumePurchase(machine, all);
    expect(outcome).toEqual({ ok: false, failure: { code: 'Unknown', message: 'failed' } });
    expect(machine.getState().phase).toBe('failed');
  });
});
