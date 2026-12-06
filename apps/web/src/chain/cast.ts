import { decodeCastResult, isCastResultCode } from '@deeppull/game-data';
import { zeroHash, type Hex, type TransactionReceipt } from 'viem';

import { CAST_ACTION, castView, type CastView } from '../systems/fishing-flow.ts';
import { castRecordId } from './events.ts';
import { readUntil, type ReadUntilOptions } from './read-until.ts';
import {
  runTransaction,
  type TransactionFailure,
  type TransactionMachine,
  type TransactionOutcome,
} from './transaction-machine.ts';

/**
 * One cast from the transaction to the decrypted result (PRD 8.4 and 13.5). The session key
 * sends the transaction; the result and the outcome word of the new record are decrypted for
 * the wallet in one batch.
 */

/** The fields of a cast record that the result is read from. */
export interface CastRecordHandles {
  /** Handle of the encrypted result code. */
  readonly result: Hex;
  /** Handle of the encrypted outcome word. */
  readonly outcome: Hex;
  /** The magnet capacity the cast was made with: a public snapshot. */
  readonly capacityGrams: number;
}

/** What a cast needs from the chain and from the Zama SDK. */
export interface CastSteps {
  /** Sends `cast` from the session key and resolves to the hash. */
  readonly send: () => Promise<`0x${string}`>;
  /** Resolves to the receipt once the transaction is mined and did not revert. */
  readonly receipt: (hash: `0x${string}`) => Promise<Pick<TransactionReceipt, 'logs'>>;
  /** Reads a cast record of the player. */
  readonly record: (recordId: bigint) => Promise<CastRecordHandles>;
  /** Decrypts integers the wallet may read, in the order of the handles. */
  readonly decryptOwn: (handles: readonly Hex[]) => Promise<readonly bigint[]>;
  /** Whether the player owns the Bomb Disposal Kit: a lifted hazard is then defused. */
  readonly bombKit: boolean;
  readonly describeFailure: (error: unknown) => TransactionFailure;
  /** How the record is read again while the node has not caught up with the cast. */
  readonly retry?: ReadUntilOptions;
}

/** A cast with its decrypted result. */
export interface CastReveal {
  readonly recordId: bigint;
  readonly view: CastView;
  /** True when the magnet hooked the object lying in the cell, false for a drifter (ADR 0015). */
  readonly hooked: boolean;
}

export function castAndReveal(
  machine: TransactionMachine,
  steps: CastSteps,
): Promise<TransactionOutcome<CastReveal>> {
  let recordId: bigint | undefined;
  return runTransaction(machine, {
    action: CAST_ACTION,
    submit: steps.send,
    confirm: async (hash) => {
      recordId = castRecordId(await steps.receipt(hash));
    },
    decrypt: async () => {
      if (recordId === undefined) throw new Error('The cast has no record.');
      const id = recordId;
      // The contract returns an empty record for an id it does not hold yet: a lagging node.
      // Its zero handles must never be decrypted into a result.
      const record = await readUntil(
        () => steps.record(id),
        (read) => read.result !== zeroHash,
        steps.retry,
      );
      if (record.result === zeroHash) throw new Error('The cast record is not readable yet.');
      const [result, outcome] = await steps.decryptOwn([record.result, record.outcome]);
      if (result === undefined || outcome === undefined) {
        throw new Error('The cast record could not be decrypted.');
      }
      const code = Number(result);
      if (!isCastResultCode(code)) throw new RangeError('The cast result is not a result code.');
      const { result: decoded, hooked } = decodeCastResult(code);
      const view = castView(decoded, outcome, record.capacityGrams, steps.bombKit);
      return { recordId, view, hooked };
    },
    describeFailure: steps.describeFailure,
  });
}
