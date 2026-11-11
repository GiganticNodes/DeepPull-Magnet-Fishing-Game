import { deepPullGameAbi, isEmptyHandle, type PublicValuesProof } from '@deeppull/fhe-client';
import { RECORD_REVEAL_BATCH_MAX } from '@deeppull/game-data';
import { parseEventLogs, type Hex, type TransactionReceipt } from 'viem';

import type { RevealedValues } from '../knowledge/verify.ts';
import { MissingEventError } from './events.ts';
import {
  resumeTransaction,
  runTransaction,
  type TransactionFailure,
  type TransactionMachine,
  type TransactionOutcome,
} from './transaction-machine.ts';

/**
 * The season reveal (PRD 8.14). After the season anyone may run these steps, so the session key
 * sends them: it holds gas money, and no player check applies to them.
 *
 * 1. `revealScores` makes the lifetime earnings publicly decryptable; `publishScores` stores
 *    them with the KMS proof. The two are one action, and a reveal that stopped between them is
 *    published at the next visit, like a purchase (PRD 8.8).
 * 2. `revealRecords` makes the cast records of a player public, in order, a batch at a time.
 * 3. `verifyRecord` checks one revealed record against the published tables on chain.
 */

/** The action names of the reveal in the transaction machine. */
export const SCORES_ACTION = 'scores';
export const RECORDS_ACTION = 'records';
export const VERIFY_ACTION = 'verify';

/** Progress of the score reveal, as `revealState` returns it. */
export interface RevealState {
  readonly scoresRevealed: boolean;
  readonly scoresPublished: boolean;
}

/** What publishing the scores needs from the chain and from the Zama SDK. */
export interface PublishSteps {
  readonly readState: () => Promise<RevealState>;
  /** The lifetime earnings handle of every registered player, in registration order. */
  readonly earningsHandles: () => Promise<readonly Hex[]>;
  /** Decrypts publicly decryptable values with one KMS proof. */
  readonly prove: (handles: readonly Hex[]) => Promise<PublicValuesProof>;
  /** Sends `publishScores` and resolves once it is mined. */
  readonly publish: (abiEncodedCleartexts: Hex, decryptionProof: Hex) => Promise<void>;
  readonly describeFailure: (error: unknown) => TransactionFailure;
}

export interface ScoreSteps extends PublishSteps {
  /** Sends `revealScores` and resolves to its hash. */
  readonly reveal: () => Promise<`0x${string}`>;
  /** Resolves once the reveal is mined and did not revert. */
  readonly confirm: (hash: `0x${string}`) => Promise<void>;
}

/**
 * The earnings handles the proof covers: a player who never sold has no handle, earns zero, and
 * is left out. The order stays the registration order, as `publishScores` reads it.
 */
export function sellerHandles(handles: readonly Hex[]): Hex[] {
  return handles.filter((handle) => !isEmptyHandle(handle));
}

async function publishedMeanwhile(steps: PublishSteps): Promise<boolean> {
  try {
    return (await steps.readState()).scoresPublished;
  } catch {
    return false;
  }
}

/** Decrypts the revealed earnings and publishes them. Does nothing once they are published. */
async function publish(steps: PublishSteps): Promise<void> {
  if ((await steps.readState()).scoresPublished) return;
  const handles = sellerHandles(await steps.earningsHandles());
  // Nobody sold: every final score is zero, and the contract checks no proof.
  const proof =
    handles.length === 0
      ? { abiEncodedCleartexts: '0x' as const, decryptionProof: '0x' as const }
      : await steps.prove(handles);
  try {
    await steps.publish(proof.abiEncodedCleartexts, proof.decryptionProof);
  } catch (error) {
    // Lost the race against another publisher: the scores are final all the same.
    if (steps.describeFailure(error).code === 'ScoresAlreadyPublished') return;
    if (await publishedMeanwhile(steps)) return;
    throw error;
  }
}

/** Publishes the scores of a reveal that was sent during an earlier visit, or by anyone else. */
export function publishScores(
  machine: TransactionMachine,
  steps: PublishSteps,
): Promise<TransactionOutcome<void>> {
  return resumeTransaction(machine, {
    action: SCORES_ACTION,
    decrypt: () => publish(steps),
    describeFailure: steps.describeFailure,
  });
}

/** Reveals the scores and publishes them: one action with one progress. */
export async function revealScores(
  machine: TransactionMachine,
  steps: ScoreSteps,
): Promise<TransactionOutcome<void>> {
  const outcome = await runTransaction(machine, {
    action: SCORES_ACTION,
    submit: steps.reveal,
    confirm: steps.confirm,
    decrypt: () => publish(steps),
    describeFailure: steps.describeFailure,
  });
  // Somebody else revealed the scores a moment earlier: the publication is what is left.
  if (!outcome.ok && outcome.failure.code === 'ScoresAlreadyRevealed') {
    return publishScores(machine, steps);
  }
  return outcome;
}

/** What revealing a batch of cast records needs from the chain. */
export interface RecordRevealSteps {
  /** `recordsRevealedOf(player)`: the batch starts there. */
  readonly readRevealed: () => Promise<bigint>;
  /** Sends `revealRecords(player, fromRecord, count)` and resolves to its hash. */
  readonly send: (fromRecord: bigint, count: number) => Promise<`0x${string}`>;
  readonly confirm: (hash: `0x${string}`) => Promise<void>;
  readonly describeFailure: (error: unknown) => TransactionFailure;
}

/** How often a batch is tried when somebody else keeps revealing the same player first. */
const BATCH_ATTEMPTS = 3;

/**
 * Sends the next batch. Every batch asks for the most records a call may reveal: the contract
 * ends it with the last record, and refuses with `NothingToReveal` before anything is mined when
 * none is left. A batch that somebody else revealed a moment earlier is read again and resent.
 */
async function sendBatch(steps: RecordRevealSteps): Promise<`0x${string}`> {
  for (let attempt = 1; ; attempt += 1) {
    const fromRecord = await steps.readRevealed();
    try {
      return await steps.send(fromRecord, RECORD_REVEAL_BATCH_MAX);
    } catch (error) {
      const raced = steps.describeFailure(error).code === 'RevealOutOfOrder';
      if (!raced || attempt >= BATCH_ATTEMPTS) throw error;
    }
  }
}

/** Reveals the next cast records of a player, up to 40 of them. */
export function revealNextBatch(
  machine: TransactionMachine,
  steps: RecordRevealSteps,
): Promise<TransactionOutcome<undefined>> {
  return runTransaction(machine, {
    action: RECORDS_ACTION,
    submit: () => sendBatch(steps),
    confirm: steps.confirm,
    describeFailure: steps.describeFailure,
  });
}

/** The encrypted fields of a cast record, as `getRecord` returns them. */
export interface RecordHandles {
  readonly roll: Hex;
  readonly result: Hex;
  readonly outcome: Hex;
  readonly contentCode: Hex;
  readonly opened: boolean;
}

/**
 * The handles a revealed record is proven with, in the order `verifyRecord` lists them: roll,
 * result, and outcome, then the content code when the record was opened.
 */
export function recordHandles(record: RecordHandles): Hex[] {
  const handles = [record.roll, record.result, record.outcome];
  return record.opened ? [...handles, record.contentCode] : handles;
}

/** The decrypted values of a revealed record, given in the order of `recordHandles`. */
export function revealedValues(opened: boolean, values: readonly bigint[]): RevealedValues {
  const [roll, result, outcome, content] = values;
  if (roll === undefined || result === undefined || outcome === undefined) {
    throw new RangeError('A revealed record lacks its roll, result, or outcome.');
  }
  if (opened && content === undefined) {
    throw new RangeError('An opened record lacks its content.');
  }
  return {
    roll: Number(roll),
    result: Number(result),
    outcome,
    content: opened && content !== undefined ? Number(content) : undefined,
  };
}

/** The verdict of the `RecordVerified` event a `verifyRecord` transaction emitted. */
export function recordVerdict(receipt: Pick<TransactionReceipt, 'logs'>): boolean {
  const [event] = parseEventLogs({
    abi: deepPullGameAbi,
    eventName: 'RecordVerified',
    logs: receipt.logs,
  });
  if (event === undefined) throw new MissingEventError('RecordVerified');
  return event.args.consistent;
}

/** What the on chain check of one record needs from the chain and from the Zama SDK. */
export interface VerifySteps {
  /** Reads the record again and lists its handles with `recordHandles`. */
  readonly handles: () => Promise<readonly Hex[]>;
  readonly prove: (handles: readonly Hex[]) => Promise<PublicValuesProof>;
  /** Sends `verifyRecord(player, recordId, cleartexts, proof)` and resolves to its hash. */
  readonly send: (abiEncodedCleartexts: Hex, decryptionProof: Hex) => Promise<`0x${string}`>;
  /** Resolves to the receipt once the transaction is mined. Throws when it reverted. */
  readonly receipt: (hash: `0x${string}`) => Promise<Pick<TransactionReceipt, 'logs'>>;
  readonly describeFailure: (error: unknown) => TransactionFailure;
}

/**
 * Asks the contract to check one revealed record: the KMS proof of its values goes to
 * `verifyRecord`, and the verdict comes back in the `RecordVerified` event. The verdict is
 * public, so nothing is decrypted after the transaction.
 */
export async function verifyOnChain(
  machine: TransactionMachine,
  steps: VerifySteps,
): Promise<TransactionOutcome<boolean>> {
  let consistent: boolean | undefined;
  const outcome = await runTransaction(machine, {
    action: VERIFY_ACTION,
    submit: async () => {
      const proof = await steps.prove(await steps.handles());
      return steps.send(proof.abiEncodedCleartexts, proof.decryptionProof);
    },
    confirm: async (hash) => {
      consistent = recordVerdict(await steps.receipt(hash));
    },
    describeFailure: steps.describeFailure,
  });
  return outcome.ok ? { ok: true, value: consistent } : outcome;
}
