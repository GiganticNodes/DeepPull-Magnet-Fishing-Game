import { deepPullGameAbi, type PublicValuesProof } from '@deeppull/fhe-client';
import { unpackOutcomeWord } from '@deeppull/game-data';
import { parseEventLogs, type Hex, type TransactionReceipt } from 'viem';

import { readUntil, type ReadUntilOptions } from './read-until.ts';
import {
  resumeTransaction,
  runTransaction,
  type TransactionFailure,
  type TransactionMachine,
  type TransactionOutcome,
} from './transaction-machine.ts';

/**
 * The two step museum registration of PRD 8.13 as one action. `exhibit` makes the outcome word
 * of a cast record publicly decryptable, and its content code when the record was opened. The
 * client decrypts those values and sends `finalizeExhibit` with the KMS proof. The request is
 * public contract state (the exhibit state of the record), so a registration that was
 * interrupted between its steps is found and finished at the next visit.
 */

/** The action name of a registration in the transaction machine. */
export const EXHIBIT_ACTION = 'exhibit';

/** Exhibit states of a cast record, as `GameTypes.sol` numbers them. */
export const EXHIBIT_STATE = {
  none: 0,
  /** The proof covers the outcome word. */
  requested: 1,
  /** The proof covers the outcome word and the content code. */
  requestedWithContent: 2,
  registered: 3,
} as const;

/** The fields of a cast record that a registration reads. */
export interface RecordExhibit {
  readonly exhibitState: number;
  /** Handle of the outcome word. */
  readonly outcome: Hex;
  /** Handle of the content code. */
  readonly contentCode: Hex;
}

/** What the registration earned, from the `Exhibited` event. */
export interface ExhibitAward {
  readonly points: number;
  /** True when the record held a code nobody had registered before in this season. */
  readonly firstDiscovery: boolean;
}

/** What finishing a requested registration needs from the chain and from the Zama SDK. */
export interface FinalizeSteps {
  readonly recordId: bigint;
  /** Reads the record again: its exhibit state says which handles the proof covers. */
  readonly readRecord: () => Promise<RecordExhibit>;
  /** Decrypts the public values of the handles, in their order, with one KMS proof. */
  readonly prove: (handles: readonly Hex[]) => Promise<PublicValuesProof>;
  /** Sends `finalizeExhibit` and resolves to the award once it is mined. */
  readonly finalize: (proof: PublicValuesProof) => Promise<ExhibitAward | undefined>;
  readonly describeFailure: (error: unknown) => TransactionFailure;
  /** How the record is read again while the node has not caught up with a transaction. */
  readonly retry?: ReadUntilOptions;
}

export interface ExhibitSteps extends FinalizeSteps {
  /** Sends `exhibit` and resolves to its hash. */
  readonly request: () => Promise<`0x${string}`>;
  /** Resolves once the request is mined and did not revert. */
  readonly confirm: (hash: `0x${string}`) => Promise<void>;
}

/** A finished registration. Everything in it is public from now on. */
export interface ExhibitResult {
  readonly recordId: bigint;
  /** The lakebed code the proof revealed: 0 when the record held nothing. */
  readonly code: number;
  /** The content code the proof revealed: 0 when the reveal covered no content. */
  readonly contentCode: number;
  /** What the registration earned; undefined when somebody else sent the finalization first. */
  readonly award: ExhibitAward | undefined;
}

/** A record that shows no request where one was expected. */
export class ExhibitNotRequestedError extends Error {
  constructor(recordId: bigint) {
    super(`Record ${recordId} waits for no registration.`);
    this.name = 'ExhibitNotRequestedError';
  }
}

/**
 * The handles the proof has to cover, in the order `finalizeExhibit` checks them. Undefined
 * when the record waits for no finalization: not requested yet, or registered already.
 */
export function proofHandles(record: RecordExhibit): Hex[] | undefined {
  switch (record.exhibitState) {
    case EXHIBIT_STATE.requested:
      return [record.outcome];
    case EXHIBIT_STATE.requestedWithContent:
      return [record.outcome, record.contentCode];
    default:
      return undefined;
  }
}

/** The award of a mined `finalizeExhibit`, read from its `Exhibited` event. */
export function exhibitedAward(
  receipt: Pick<TransactionReceipt, 'logs'>,
): ExhibitAward | undefined {
  const [event] = parseEventLogs({
    abi: deepPullGameAbi,
    eventName: 'Exhibited',
    logs: receipt.logs,
  });
  return event === undefined
    ? undefined
    : { points: event.args.points, firstDiscovery: event.args.firstDiscovery };
}

/**
 * Proves the requested values of the record and finalizes the registration. Resolves to
 * undefined when the record is registered already: anyone may finalize, and somebody did.
 */
async function settle(steps: FinalizeSteps): Promise<ExhibitResult | undefined> {
  // Right after the request a lagging node may still show the record without it.
  const record = await readUntil(
    steps.readRecord,
    (read) => read.exhibitState !== EXHIBIT_STATE.none,
    steps.retry,
  );
  if (record.exhibitState === EXHIBIT_STATE.registered) return undefined;
  const handles = proofHandles(record);
  if (handles === undefined) throw new ExhibitNotRequestedError(steps.recordId);

  const proof = await steps.prove(handles);
  let award: ExhibitAward | undefined;
  try {
    award = await steps.finalize(proof);
  } catch (error) {
    // Lost the race against another finalizer: the find is registered all the same. A refusal
    // at simulation names the reason; a transaction that reverted at mining does not, so the
    // record says whether somebody else registered it in between.
    if (steps.describeFailure(error).code !== 'ExhibitNotRequested') {
      const after = await readUntil(
        steps.readRecord,
        (read) => read.exhibitState === EXHIBIT_STATE.registered,
        steps.retry,
      ).catch(() => undefined);
      if (after?.exhibitState !== EXHIBIT_STATE.registered) throw error;
    }
    award = undefined;
  }
  const [outcome = 0n, content = 0n] = proof.values;
  return {
    recordId: steps.recordId,
    code: unpackOutcomeWord(outcome).code,
    contentCode: handles.length === 2 ? Number(content) : 0,
    award,
  };
}

/** Requests the public reveal of a record and registers it: one action with one progress. */
export function exhibitRecord(
  machine: TransactionMachine,
  steps: ExhibitSteps,
): Promise<TransactionOutcome<ExhibitResult | undefined>> {
  return runTransaction(machine, {
    action: EXHIBIT_ACTION,
    submit: steps.request,
    confirm: steps.confirm,
    decrypt: () => settle(steps),
    describeFailure: steps.describeFailure,
  });
}

/** Finishes a registration that was requested during an earlier visit. */
export function resumeExhibit(
  machine: TransactionMachine,
  steps: FinalizeSteps,
): Promise<TransactionOutcome<ExhibitResult | undefined>> {
  return resumeTransaction(machine, {
    action: EXHIBIT_ACTION,
    decrypt: () => settle(steps),
    describeFailure: steps.describeFailure,
  });
}
