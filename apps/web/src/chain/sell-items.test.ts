import { SELL_ITEMS_BATCH_MAX } from '@deeppull/game-data';
import { describe, expect, it, vi } from 'vitest';

import {
  holdSaleSteps,
  itemSaleSteps,
  runSale,
  saleValue,
  soldRecordIds,
  type ChosenItem,
  type SaleIo,
  type SaleProgress,
  type SaleStep,
} from './sell-items.ts';
import { createTransactionMachine, type TransactionPhase } from './transaction-machine.ts';

const HASH = `0x${'ab'.repeat(32)}` as const;

function item(recordId: number, vehicleClass: 1 | 2 | 3 | 4 = 1, value = 10n): ChosenItem {
  return { vehicleClass, recordId: BigInt(recordId), value };
}

function describeFailure(error: unknown) {
  const data = (error as { data?: { errorName?: string } }).data;
  return { code: data?.errorName ?? 'Unknown', message: 'failed' };
}

function revert(errorName: string): Error {
  return Object.assign(new Error('reverted'), { data: { errorName } });
}

function io(overrides: Partial<SaleIo> = {}) {
  const send = vi.fn<(step: SaleStep) => Promise<`0x${string}`>>(() => Promise.resolve(HASH));
  const all: SaleIo = {
    send,
    confirm: vi.fn(() => Promise.resolve()),
    describeFailure,
    ...overrides,
  };
  return { ...all, sent: send };
}

function watch() {
  const machine = createTransactionMachine();
  const phases: TransactionPhase[] = [];
  machine.subscribe(() => phases.push(machine.getState().phase));
  return { machine, phases };
}

describe('itemSaleSteps', () => {
  it('sells one catch in one transaction', () => {
    expect(itemSaleSteps([item(4, 1, 15n)])).toEqual([
      { kind: 'items', vehicleClass: 1, recordIds: [4n], value: 15n },
    ]);
  });

  it('splits a choice larger than the contract cap into batches of the cap', () => {
    const items = Array.from({ length: 2 * SELL_ITEMS_BATCH_MAX + 3 }, (_, id) => item(id));
    const steps = itemSaleSteps(items);
    expect(steps.map((step) => (step.kind === 'items' ? step.recordIds.length : 0))).toEqual([
      SELL_ITEMS_BATCH_MAX,
      SELL_ITEMS_BATCH_MAX,
      3,
    ]);
    expect(soldRecordIds(steps)).toEqual(items.map((chosen) => chosen.recordId));
    expect(saleValue(steps)).toBe(BigInt(items.length) * 10n);
  });

  it('keeps each hold in its own transactions, in class order, oldest record first', () => {
    const steps = itemSaleSteps([item(9, 2, 5n), item(3, 1, 7n), item(1, 2, 6n), item(2, 1, 8n)]);
    expect(steps).toEqual([
      { kind: 'items', vehicleClass: 1, recordIds: [2n, 3n], value: 15n },
      { kind: 'items', vehicleClass: 2, recordIds: [1n, 9n], value: 11n },
    ]);
  });

  it('names a record once even when it was chosen twice, across a batch edge too', () => {
    const steps = itemSaleSteps([item(1), item(2), item(2), item(3)], 2);
    expect(steps.map((step) => (step.kind === 'items' ? step.recordIds : []))).toEqual([
      [1n, 2n],
      [3n],
    ]);
  });

  it('has no transaction for an empty choice and refuses a cap below one', () => {
    expect(itemSaleSteps([])).toEqual([]);
    expect(() => itemSaleSteps([item(1)], 0)).toThrow(RangeError);
  });
});

describe('holdSaleSteps', () => {
  it('sells every loaded hold whole and marks no record on its own', () => {
    const steps = holdSaleSteps([
      { vehicleClass: 1, value: 120n },
      { vehicleClass: 3, value: 40n },
    ]);
    expect(steps).toEqual([
      { kind: 'hold', vehicleClass: 1, value: 120n },
      { kind: 'hold', vehicleClass: 3, value: 40n },
    ]);
    expect(soldRecordIds(steps)).toEqual([]);
    expect(saleValue(steps)).toBe(160n);
  });
});

describe('runSale', () => {
  it('sends every transaction through one machine and reports the progress', async () => {
    const { machine, phases } = watch();
    const steps = itemSaleSteps(Array.from({ length: 10 }, (_, id) => item(id)));
    const progress: SaleProgress[] = [];
    const stepsDone: SaleStep[] = [];
    const calls = io({
      onProgress: (seen) => progress.push(seen),
      onStepDone: (step) => stepsDone.push(step),
    });
    const outcome = await runSale(machine, steps, calls);
    expect(outcome).toEqual({ ok: true, done: steps });
    expect(stepsDone).toEqual(steps);
    expect(calls.sent.mock.calls.map(([step]) => step)).toEqual(steps);
    expect(progress).toEqual([
      { done: 0, total: 2 },
      { done: 1, total: 2 },
      { done: 2, total: 2 },
    ]);
    expect(phases).toEqual([
      'preparing',
      'pending',
      'confirmed',
      'done',
      'preparing',
      'pending',
      'confirmed',
      'done',
    ]);
    expect(machine.getState().action).toBe('sell');
  });

  it('stops at the first refused transaction and returns what is left to send', async () => {
    const { machine } = watch();
    const steps = itemSaleSteps(Array.from({ length: 20 }, (_, id) => item(id)));
    let sent = 0;
    const calls = io({
      send: vi.fn(() => {
        sent += 1;
        return sent === 2 ? Promise.reject(revert('NotArrived')) : Promise.resolve(HASH);
      }),
    });
    const outcome = await runSale(machine, steps, calls);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.done).toEqual(steps.slice(0, 1));
    expect(outcome.left).toEqual(steps.slice(1));
    expect(outcome.failure.code).toBe('NotArrived');
    expect(sent).toBe(2);
    expect(machine.getState().phase).toBe('failed');
  });

  it('finishes at once with nothing to send', async () => {
    const { machine, phases } = watch();
    const calls = io();
    expect(await runSale(machine, [], calls)).toEqual({ ok: true, done: [] });
    expect(calls.sent).not.toHaveBeenCalled();
    expect(phases).toEqual([]);
  });
});
