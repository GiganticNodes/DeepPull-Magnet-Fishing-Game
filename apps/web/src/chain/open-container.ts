import type { Hex } from 'viem';

import {
  runTransaction,
  type TransactionFailure,
  type TransactionMachine,
  type TransactionOutcome,
} from './transaction-machine.ts';

/** The action name of an opening in the transaction machine. */
export const OPEN_ACTION = 'open';

/** What opening a container needs from the chain and from the Zama SDK. */
export interface OpenSteps {
  /** Sends `openContainer` from the session key and resolves to the hash. */
  readonly send: () => Promise<`0x${string}`>;
  /** Resolves once the transaction is mined and did not revert. */
  readonly confirm: (hash: `0x${string}`) => Promise<void>;
  /** Reads the content code handle of the record again. */
  readonly contentHandle: () => Promise<Hex>;
  /** Decrypts integers the wallet may read, in the order of the handles. */
  readonly decryptOwn: (handles: readonly Hex[]) => Promise<readonly bigint[]>;
  readonly describeFailure: (error: unknown) => TransactionFailure;
}

/**
 * Opens a container (PRD 8.6) and decrypts what it held. The content code becomes readable by
 * the wallet with the opening, so it is decrypted right after the transaction.
 */
export function openAndReveal(
  machine: TransactionMachine,
  steps: OpenSteps,
): Promise<TransactionOutcome<number>> {
  return runTransaction(machine, {
    action: OPEN_ACTION,
    submit: steps.send,
    confirm: steps.confirm,
    decrypt: async () => {
      const [content] = await steps.decryptOwn([await steps.contentHandle()]);
      if (content === undefined) throw new Error('The content could not be decrypted.');
      return Number(content);
    },
    describeFailure: steps.describeFailure,
  });
}
