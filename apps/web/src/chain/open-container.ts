import { contentByCode } from '@deeppull/game-data';
import type { Hex } from 'viem';

import { readUntil, type ReadUntilOptions } from './read-until.ts';
import {
  runTransaction,
  type TransactionFailure,
  type TransactionMachine,
  type TransactionOutcome,
} from './transaction-machine.ts';

/** The action name of an opening in the transaction machine. */
export const OPEN_ACTION = 'open';

/** The fields of a cast record that an opening reads back. */
export interface OpenedRecord {
  readonly opened: boolean;
  /** Handle of the content code: written by the opening. */
  readonly contentCode: Hex;
}

/** What opening a container needs from the chain and from the Zama SDK. */
export interface OpenSteps {
  /** Sends `openContainer` from the session key and resolves to the hash. */
  readonly send: () => Promise<`0x${string}`>;
  /** Resolves once the transaction is mined and did not revert. */
  readonly confirm: (hash: `0x${string}`) => Promise<void>;
  /** Reads the record again. */
  readonly readRecord: () => Promise<OpenedRecord>;
  /** Decrypts integers the wallet may read, in the order of the handles. */
  readonly decryptOwn: (handles: readonly Hex[]) => Promise<readonly bigint[]>;
  readonly describeFailure: (error: unknown) => TransactionFailure;
  /** How the record is read again while the node has not caught up with the opening. */
  readonly retry?: ReadUntilOptions;
}

/**
 * Opens a container (PRD 8.6) and decrypts what it held. The content code becomes readable by
 * the wallet with the opening, so it is decrypted right after the transaction, from a read of
 * the record that already shows the opening.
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
      const record = await readUntil(steps.readRecord, (read) => read.opened, steps.retry);
      if (!record.opened) throw new Error('The opening is not readable yet.');
      const [content] = await steps.decryptOwn([record.contentCode]);
      if (content === undefined) throw new Error('The content could not be decrypted.');
      // A value outside the content table fails here, not later in a screen.
      return contentByCode(Number(content)).code;
    },
    describeFailure: steps.describeFailure,
  });
}
