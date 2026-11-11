import type { Hex, TransactionReceipt } from 'viem';

import { scanId } from './events.ts';
import { readUntil, type ReadUntilOptions } from './read-until.ts';
import {
  runTransaction,
  type TransactionFailure,
  type TransactionMachine,
  type TransactionOutcome,
} from './transaction-machine.ts';

/** The action name of a scan in the transaction machine. */
export const SCAN_ACTION = 'scan';

/** What a scan needs from the chain and from the Zama SDK. */
export interface ScanSteps {
  /** Sends `scan` from the session key and resolves to the hash. */
  readonly send: () => Promise<`0x${string}`>;
  /** Resolves to the receipt once the transaction is mined and did not revert. */
  readonly receipt: (hash: `0x${string}`) => Promise<Pick<TransactionReceipt, 'logs'>>;
  /** Reads the signal handles of a scan of the player. */
  readonly signalHandles: (scanId: bigint) => Promise<readonly Hex[]>;
  /** Decrypts integers the wallet may read, in the order of the handles. */
  readonly decryptOwn: (handles: readonly Hex[]) => Promise<readonly bigint[]>;
  readonly describeFailure: (error: unknown) => TransactionFailure;
  /** How the scan is read again while the node has not caught up with the transaction. */
  readonly retry?: ReadUntilOptions;
}

export interface ScanReveal {
  readonly scanId: bigint;
  /** 0 nothing, 1 metal, 2 valuable, row by row over the window. */
  readonly signals: readonly number[];
}

/** Scans a window of cells (PRD 8.9) and decrypts its signals for the wallet in one batch. */
export function scanAndReveal(
  machine: TransactionMachine,
  steps: ScanSteps,
): Promise<TransactionOutcome<ScanReveal>> {
  let id: bigint | undefined;
  return runTransaction(machine, {
    action: SCAN_ACTION,
    submit: steps.send,
    confirm: async (hash) => {
      id = scanId(await steps.receipt(hash));
    },
    decrypt: async () => {
      if (id === undefined) throw new Error('The scan has no record.');
      const scan = id;
      // The contract returns an empty scan for an id it does not hold yet: a lagging node.
      const handles = await readUntil(
        () => steps.signalHandles(scan),
        (read) => read.length > 0,
        steps.retry,
      );
      if (handles.length === 0) throw new Error('The scan is not readable yet.');
      const signals = await steps.decryptOwn(handles);
      if (signals.length !== handles.length) throw new Error('The signals could not be decrypted.');
      return { scanId: id, signals: signals.map(Number) };
    },
    describeFailure: steps.describeFailure,
  });
}
