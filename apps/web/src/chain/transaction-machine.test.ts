import { describe, expect, it, vi } from 'vitest';

import {
  IDLE,
  InvalidTransitionError,
  createTransactionMachine,
  isBusy,
  resumeTransaction,
  runTransaction,
  transition,
  type TransactionEvent,
  type TransactionPhase,
  type TransactionState,
} from './transaction-machine.ts';

const HASH = `0x${'ab'.repeat(32)}` as const;
const FAILURE = { code: 'NotArrived', message: 'You are still on the road.' };

/** Walks the machine through a list of events. */
function after(...events: TransactionEvent[]): TransactionState {
  return events.reduce(transition, IDLE);
}

describe('transition', () => {
  it('runs a session key transaction: no signature step', () => {
    const phases: TransactionPhase[] = [];
    let state = IDLE;
    for (const event of [
      { type: 'start', action: 'cast' },
      { type: 'submitted', hash: HASH },
      { type: 'confirmed' },
      { type: 'decrypt' },
      { type: 'finish' },
    ] satisfies TransactionEvent[]) {
      state = transition(state, event);
      phases.push(state.phase);
    }
    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'decrypting', 'done']);
    expect(state.action).toBe('cast');
    expect(state.hash).toBe(HASH);
  });

  it('runs a wallet transaction through the signature step', () => {
    const state = after({ type: 'start', action: 'register' }, { type: 'requestSignature' });
    expect(state.phase).toBe('awaitingSignature');
    expect(transition(state, { type: 'submitted', hash: HASH }).phase).toBe('pending');
  });

  it('finishes without decryption when nothing encrypted comes back', () => {
    const state = after(
      { type: 'start', action: 'travel' },
      { type: 'submitted', hash: HASH },
      { type: 'confirmed' },
      { type: 'finish' },
    );
    expect(state.phase).toBe('done');
  });

  it('can fail in every active phase and keeps the reason', () => {
    const active: TransactionState[] = [
      after({ type: 'start', action: 'cast' }),
      after({ type: 'start', action: 'register' }, { type: 'requestSignature' }),
      after({ type: 'start', action: 'cast' }, { type: 'submitted', hash: HASH }),
      after(
        { type: 'start', action: 'cast' },
        { type: 'submitted', hash: HASH },
        { type: 'confirmed' },
      ),
      after(
        { type: 'start', action: 'cast' },
        { type: 'submitted', hash: HASH },
        { type: 'confirmed' },
        { type: 'decrypt' },
      ),
    ];
    for (const state of active) {
      const failed = transition(state, { type: 'fail', failure: FAILURE });
      expect(failed.phase, state.phase).toBe('failed');
      expect(failed.failure).toEqual(FAILURE);
      expect(failed.action).toBe(state.action);
    }
  });

  it('leaves done and failed by a new start or a reset', () => {
    const done = after(
      { type: 'start', action: 'travel' },
      { type: 'submitted', hash: HASH },
      { type: 'confirmed' },
      { type: 'finish' },
    );
    const failed = transition(after({ type: 'start', action: 'cast' }), {
      type: 'fail',
      failure: FAILURE,
    });
    for (const state of [done, failed]) {
      expect(transition(state, { type: 'reset' })).toEqual(IDLE);
      const restarted = transition(state, { type: 'start', action: 'sell' });
      expect(restarted).toEqual({ ...IDLE, phase: 'preparing', action: 'sell' });
    }
  });

  it('refuses a step that does not follow from the phase', () => {
    expect(() => transition(IDLE, { type: 'confirmed' })).toThrow(InvalidTransitionError);
    expect(() => transition(IDLE, { type: 'fail', failure: FAILURE })).toThrow(
      InvalidTransitionError,
    );
    const pending = after({ type: 'start', action: 'cast' }, { type: 'submitted', hash: HASH });
    expect(() => transition(pending, { type: 'start', action: 'cast' })).toThrow(/pending.*start/);
    expect(() => transition(pending, { type: 'decrypt' })).toThrow(InvalidTransitionError);
  });

  it('is busy from the start until it is done or has failed', () => {
    expect(isBusy(IDLE)).toBe(false);
    expect(isBusy(after({ type: 'start', action: 'cast' }))).toBe(true);
    expect(
      isBusy(
        transition(after({ type: 'start', action: 'cast' }), { type: 'fail', failure: FAILURE }),
      ),
    ).toBe(false);
  });
});

describe('createTransactionMachine', () => {
  it('tells its listeners about every change until they unsubscribe', () => {
    const machine = createTransactionMachine();
    const seen: TransactionPhase[] = [];
    const unsubscribe = machine.subscribe(() => seen.push(machine.getState().phase));
    machine.send({ type: 'start', action: 'cast' });
    machine.send({ type: 'submitted', hash: HASH });
    unsubscribe();
    machine.send({ type: 'confirmed' });
    expect(seen).toEqual(['preparing', 'pending']);
    expect(machine.getState().phase).toBe('confirmed');
  });
});

describe('runTransaction', () => {
  const describeFailure = (error: unknown) => ({
    code: 'Unknown',
    message: error instanceof Error ? error.message : 'failed',
  });

  it('drives a session key transaction with decryption to done and returns the result', async () => {
    const machine = createTransactionMachine();
    const phases: TransactionPhase[] = [];
    machine.subscribe(() => phases.push(machine.getState().phase));
    const result = await runTransaction(machine, {
      action: 'cast',
      submit: () => Promise.resolve(HASH),
      confirm: () => Promise.resolve(),
      decrypt: () => Promise.resolve('Bottle Caps'),
      describeFailure,
    });
    expect(result).toEqual({ ok: true, value: 'Bottle Caps' });
    expect(phases).toEqual(['preparing', 'pending', 'confirmed', 'decrypting', 'done']);
  });

  it('asks for a signature when the wallet sends the transaction', async () => {
    const machine = createTransactionMachine();
    const phases: TransactionPhase[] = [];
    machine.subscribe(() => phases.push(machine.getState().phase));
    await runTransaction(machine, {
      action: 'register',
      wallet: true,
      submit: () => Promise.resolve(HASH),
      confirm: () => Promise.resolve(),
      describeFailure,
    });
    expect(phases).toEqual(['preparing', 'awaitingSignature', 'pending', 'confirmed', 'done']);
  });

  it('ends in failed with a described reason when a step throws', async () => {
    const machine = createTransactionMachine();
    const confirm = vi.fn(() => Promise.reject(new Error('reverted')));
    const decrypt = vi.fn(() => Promise.resolve(1));
    const result = await runTransaction(machine, {
      action: 'cast',
      submit: () => Promise.resolve(HASH),
      confirm,
      decrypt,
      describeFailure,
    });
    expect(result).toEqual({ ok: false, failure: { code: 'Unknown', message: 'reverted' } });
    expect(machine.getState().phase).toBe('failed');
    expect(machine.getState().hash).toBe(HASH);
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('refuses to start while another transaction is running', async () => {
    const machine = createTransactionMachine();
    machine.send({ type: 'start', action: 'cast' });
    await expect(
      runTransaction(machine, {
        action: 'sell',
        submit: () => Promise.resolve(HASH),
        confirm: () => Promise.resolve(),
        describeFailure,
      }),
    ).rejects.toThrow(InvalidTransitionError);
  });
});

describe('resumeTransaction', () => {
  const describeFailure = (error: unknown) => ({
    code: 'Unknown',
    message: error instanceof Error ? error.message : 'failed',
  });

  it('skips the transaction and finishes what was left', async () => {
    const machine = createTransactionMachine();
    const phases: TransactionPhase[] = [];
    machine.subscribe(() => phases.push(machine.getState().phase));
    const result = await resumeTransaction(machine, {
      action: 'purchase',
      decrypt: () => Promise.resolve(true),
      describeFailure,
    });
    expect(result).toEqual({ ok: true, value: true });
    expect(phases).toEqual(['preparing', 'confirmed', 'decrypting', 'done']);
    expect(machine.getState().hash).toBeUndefined();
    expect(machine.getState().action).toBe('purchase');
  });

  it('ends in failed when the rest cannot be finished', async () => {
    const machine = createTransactionMachine();
    const result = await resumeTransaction(machine, {
      action: 'purchase',
      decrypt: () => Promise.reject(new Error('relayer down')),
      describeFailure,
    });
    expect(result).toEqual({ ok: false, failure: { code: 'Unknown', message: 'relayer down' } });
    expect(machine.getState().phase).toBe('failed');
  });

  it('is only possible right after the start', () => {
    const pending = after({ type: 'start', action: 'cast' }, { type: 'submitted', hash: HASH });
    expect(() => transition(pending, { type: 'resume' })).toThrow(InvalidTransitionError);
    expect(() => transition(IDLE, { type: 'resume' })).toThrow(InvalidTransitionError);
  });
});
