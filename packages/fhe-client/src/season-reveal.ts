import { RECORD_REVEAL_BATCH_MAX } from '@deeppull/game-data';
import type { Address, Hex } from 'viem';

import { isEmptyHandle } from './clear-values.ts';
import type { PublicValuesProof } from './handle-decryption.ts';

/**
 * The season reveal of PRD 8.14 as steps, shared by the Season screen of the client and the
 * reveal script of `@deeppull/season-ops`. Nothing here reads the chain or sends a transaction:
 * the callers read the state, plan with these functions, and send what is missing.
 *
 * 1. `revealScores()` makes the lifetime earnings publicly decryptable.
 * 2. `publishScores(cleartexts, proof)` stores them with one KMS proof.
 * 3. `revealRecords(player, fromRecord, count)` makes the cast records of a player public, in
 *    order, at most `RECORD_REVEAL_BATCH_MAX` per call.
 *
 * Anyone may run every step, so a step somebody else finished counts as done.
 */

/** Progress of the score reveal, as `revealState` returns it. */
export interface ScoreRevealState {
  readonly scoresRevealed: boolean;
  readonly scoresPublished: boolean;
}

/** How far the cast records of one player are revealed. */
export interface PlayerRevealProgress {
  readonly player: Address;
  /** `recordCount(player)`. */
  readonly records: bigint;
  /** `recordsRevealedOf(player)`: records 0 to `revealed - 1` are public. */
  readonly revealed: bigint;
}

/** What the reveal reads before it plans: the score state and every player in registration order. */
export interface RevealSnapshot extends ScoreRevealState {
  readonly players: readonly PlayerRevealProgress[];
}

/** One `revealRecords(player, fromRecord, count)` call. */
export interface RecordRevealStep {
  readonly kind: 'revealRecords';
  readonly player: Address;
  readonly fromRecord: bigint;
  readonly count: number;
}

/** One transaction of the reveal. */
export type RevealStep =
  { readonly kind: 'revealScores' } | { readonly kind: 'publishScores' } | RecordRevealStep;

/**
 * Contract errors that mean somebody else finished the step first. The step is done all the
 * same: the reveal moves on.
 */
const FINISHED_ELSEWHERE: Readonly<Record<RevealStep['kind'], string>> = {
  revealScores: 'ScoresAlreadyRevealed',
  publishScores: 'ScoresAlreadyPublished',
  revealRecords: 'NothingToReveal',
};

/**
 * The contract error of a record batch that somebody else moved on in the meantime: the batch
 * has to start where the records are revealed now. Read the progress again and resend.
 */
export const REVEAL_RACE_ERROR = 'RevealOutOfOrder';

/** True when a step failed only because somebody else finished it first. */
export function finishedElsewhere(
  kind: RevealStep['kind'],
  errorName: string | undefined,
): boolean {
  return errorName === FINISHED_ELSEWHERE[kind];
}

/**
 * Every step the reveal still needs, in the order the contract accepts them: the scores first,
 * then the records of every player in registration order, a batch at a time.
 *
 * @param snapshot The state read from the chain.
 * @param batchMax Records one `revealRecords` call reveals at most.
 */
export function planReveal(
  snapshot: RevealSnapshot,
  batchMax: number = RECORD_REVEAL_BATCH_MAX,
): RevealStep[] {
  if (!Number.isSafeInteger(batchMax) || batchMax < 1 || batchMax > RECORD_REVEAL_BATCH_MAX) {
    throw new RangeError(`A record batch holds 1 to ${RECORD_REVEAL_BATCH_MAX} records.`);
  }
  if (snapshot.scoresPublished && !snapshot.scoresRevealed) {
    throw new RangeError('The scores cannot be published before they are revealed.');
  }

  const steps: RevealStep[] = [];
  if (!snapshot.scoresRevealed) steps.push({ kind: 'revealScores' });
  if (!snapshot.scoresPublished) steps.push({ kind: 'publishScores' });

  const batch = BigInt(batchMax);
  for (const { player, records, revealed } of snapshot.players) {
    if (revealed < 0n || revealed > records) {
      throw new RangeError(`Player ${player} has ${revealed} of ${records} records revealed.`);
    }
    for (let fromRecord = revealed; fromRecord < records; fromRecord += batch) {
      const left = records - fromRecord;
      steps.push({
        kind: 'revealRecords',
        player,
        fromRecord,
        count: Number(left < batch ? left : batch),
      });
    }
  }
  return steps;
}

/**
 * A planned record batch, brought up to date with the records revealed now. Undefined when
 * somebody else revealed the whole batch meanwhile; a batch they revealed in part starts after
 * their part.
 *
 * @param step The planned batch.
 * @param revealed `recordsRevealedOf(player)`, read just before sending.
 */
export function refreshRecordStep(
  step: RecordRevealStep,
  revealed: bigint,
): RecordRevealStep | undefined {
  const end = step.fromRecord + BigInt(step.count);
  if (revealed >= end) return undefined;
  if (revealed < step.fromRecord) {
    throw new RangeError(
      `Records of ${step.player} are revealed up to ${revealed}, before the batch at ${step.fromRecord}: an earlier batch is missing.`,
    );
  }
  return { ...step, fromRecord: revealed, count: Number(end - revealed) };
}

/** True when the score step is done in the state read just before sending it. */
export function scoreStepDone(
  kind: 'revealScores' | 'publishScores',
  state: ScoreRevealState,
): boolean {
  return kind === 'revealScores' ? state.scoresRevealed : state.scoresPublished;
}

/**
 * The earnings handles the score proof covers: a player who never sold has no handle, earns
 * zero, and is left out. The order stays the registration order, as `publishScores` reads it.
 */
export function sellerHandles(handles: readonly Hex[]): Hex[] {
  return handles.filter((handle) => !isEmptyHandle(handle));
}

/** What `publishScores` receives. */
export interface ScoresProof {
  /** Players whose earnings the proof covers. */
  readonly sellers: number;
  readonly abiEncodedCleartexts: Hex;
  readonly decryptionProof: Hex;
}

/**
 * The cleartexts and the KMS proof `publishScores` takes. When nobody sold, every final score
 * is zero and the contract checks no proof, so nothing is decrypted.
 *
 * @param earningsHandles `lifetimeEarningsOf` of every registered player, in registration order.
 * @param prove The public decryption with one KMS proof for several handles.
 */
export async function proveScores(
  earningsHandles: readonly Hex[],
  prove: (handles: readonly Hex[]) => Promise<PublicValuesProof>,
): Promise<ScoresProof> {
  const handles = sellerHandles(earningsHandles);
  if (handles.length === 0) {
    return { sellers: 0, abiEncodedCleartexts: '0x', decryptionProof: '0x' };
  }
  const proof = await prove(handles);
  return {
    sellers: handles.length,
    abiEncodedCleartexts: proof.abiEncodedCleartexts,
    decryptionProof: proof.decryptionProof,
  };
}
