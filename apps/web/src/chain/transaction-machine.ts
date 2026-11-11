/**
 * The state machine every chain action goes through (PRD 13.3). It is pure and knows nothing
 * about React or viem: screens and scenes subscribe to it, so that waiting for a transaction
 * looks like part of the game.
 */

export type TransactionPhase =
  | 'idle'
  | 'preparing'
  | 'awaitingSignature'
  | 'pending'
  | 'confirmed'
  | 'decrypting'
  | 'done'
  | 'failed';

/** Why a transaction failed, in words a player can act on. */
export interface TransactionFailure {
  /** Name of the contract error, or a short code for anything else. */
  readonly code: string;
  readonly message: string;
  /** What the player can do next, when there is something to do. */
  readonly hint?: string;
}

export interface TransactionState {
  readonly phase: TransactionPhase;
  /** What the transaction does: `cast`, `travel`, `sell`. */
  readonly action: string | undefined;
  readonly hash: `0x${string}` | undefined;
  readonly failure: TransactionFailure | undefined;
}

export type TransactionEvent =
  | { readonly type: 'start'; readonly action: string }
  /** The wallet is asked to sign. Session key transactions skip this step. */
  | { readonly type: 'requestSignature' }
  | { readonly type: 'submitted'; readonly hash: `0x${string}` }
  | { readonly type: 'confirmed' }
  /** The transaction was mined during an earlier visit: only what follows it is left to do. */
  | { readonly type: 'resume' }
  /** Encrypted results are being decrypted. Actions without them skip this step. */
  | { readonly type: 'decrypt' }
  | { readonly type: 'finish' }
  | { readonly type: 'fail'; readonly failure: TransactionFailure }
  | { readonly type: 'reset' };

export const IDLE: TransactionState = {
  phase: 'idle',
  action: undefined,
  hash: undefined,
  failure: undefined,
};

/** The events each phase accepts. Every phase has an exit. */
const ALLOWED: Record<TransactionPhase, readonly TransactionEvent['type'][]> = {
  idle: ['start'],
  preparing: ['requestSignature', 'submitted', 'resume', 'fail'],
  awaitingSignature: ['submitted', 'fail'],
  pending: ['confirmed', 'fail'],
  confirmed: ['decrypt', 'finish', 'fail'],
  decrypting: ['finish', 'fail'],
  done: ['start', 'reset'],
  failed: ['start', 'reset'],
};

/** A step that does not follow from the current phase: a programming error. */
export class InvalidTransitionError extends Error {
  constructor(phase: TransactionPhase, event: TransactionEvent['type']) {
    super(`A transaction that is ${phase} cannot ${event}.`);
    this.name = 'InvalidTransitionError';
  }
}

/** The state after an event. */
export function transition(state: TransactionState, event: TransactionEvent): TransactionState {
  if (!ALLOWED[state.phase].includes(event.type)) {
    throw new InvalidTransitionError(state.phase, event.type);
  }
  switch (event.type) {
    case 'start':
      return { ...IDLE, phase: 'preparing', action: event.action };
    case 'requestSignature':
      return { ...state, phase: 'awaitingSignature' };
    case 'submitted':
      return { ...state, phase: 'pending', hash: event.hash };
    case 'confirmed':
    case 'resume':
      return { ...state, phase: 'confirmed' };
    case 'decrypt':
      return { ...state, phase: 'decrypting' };
    case 'finish':
      return { ...state, phase: 'done' };
    case 'fail':
      return { ...state, phase: 'failed', failure: event.failure };
    case 'reset':
      return IDLE;
  }
}

/** True while a transaction is on its way: from the start until it is done or has failed. */
export function isBusy(state: TransactionState): boolean {
  return state.phase !== 'idle' && state.phase !== 'done' && state.phase !== 'failed';
}

/** A transaction state that can be observed, in the shape `useSyncExternalStore` takes. */
export interface TransactionMachine {
  readonly getState: () => TransactionState;
  readonly send: (event: TransactionEvent) => void;
  /** Calls `listener` after every change. Returns the function that ends the subscription. */
  readonly subscribe: (listener: () => void) => () => void;
}

export function createTransactionMachine(): TransactionMachine {
  let state = IDLE;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    send(event) {
      state = transition(state, event);
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The steps of one chain action. */
export interface TransactionSteps<TResult> {
  readonly action: string;
  /** True when the player's wallet signs: `register`, `setSession`, a gas top up. */
  readonly wallet?: boolean;
  /** Sends the transaction and resolves to its hash. */
  readonly submit: () => Promise<`0x${string}`>;
  /** Resolves once the transaction is mined and did not revert. */
  readonly confirm: (hash: `0x${string}`) => Promise<void>;
  /** Decrypts what the transaction produced, when it produced something encrypted. */
  readonly decrypt?: () => Promise<TResult>;
  /** Turns whatever a step threw into a reason for the player. */
  readonly describeFailure: (error: unknown) => TransactionFailure;
}

export type TransactionOutcome<TResult> =
  | { readonly ok: true; readonly value: TResult | undefined }
  | { readonly ok: false; readonly failure: TransactionFailure };

/**
 * Runs one chain action and drives the machine through its phases. A step that throws ends the
 * action in `failed`; the outcome says which it was, so callers never need a try block.
 */
export async function runTransaction<TResult = undefined>(
  machine: TransactionMachine,
  steps: TransactionSteps<TResult>,
): Promise<TransactionOutcome<TResult>> {
  machine.send({ type: 'start', action: steps.action });
  try {
    if (steps.wallet === true) machine.send({ type: 'requestSignature' });
    const hash = await steps.submit();
    machine.send({ type: 'submitted', hash });
    await steps.confirm(hash);
    machine.send({ type: 'confirmed' });

    let value: TResult | undefined;
    if (steps.decrypt !== undefined) {
      machine.send({ type: 'decrypt' });
      value = await steps.decrypt();
    }
    machine.send({ type: 'finish' });
    return { ok: true, value };
  } catch (error) {
    const failure = steps.describeFailure(error);
    machine.send({ type: 'fail', failure });
    return { ok: false, failure };
  }
}

/** What is left of an action whose transaction was mined during an earlier visit. */
export interface ResumeSteps<TResult> {
  readonly action: string;
  /** Finishes the action: the decryption and whatever follows it. */
  readonly decrypt: () => Promise<TResult>;
  readonly describeFailure: (error: unknown) => TransactionFailure;
}

/**
 * Picks up an action after its transaction: a two step action that was interrupted between
 * its steps is resumed here (PRD 8.8). The machine goes straight from `preparing` to
 * `confirmed`, then through `decrypting` to `done` or `failed`.
 */
export async function resumeTransaction<TResult>(
  machine: TransactionMachine,
  steps: ResumeSteps<TResult>,
): Promise<TransactionOutcome<TResult>> {
  machine.send({ type: 'start', action: steps.action });
  try {
    machine.send({ type: 'resume' });
    machine.send({ type: 'decrypt' });
    const value = await steps.decrypt();
    machine.send({ type: 'finish' });
    return { ok: true, value };
  } catch (error) {
    const failure = steps.describeFailure(error);
    machine.send({ type: 'fail', failure });
    return { ok: false, failure };
  }
}
