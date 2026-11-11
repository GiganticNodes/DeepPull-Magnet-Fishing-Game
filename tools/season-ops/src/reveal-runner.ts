import {
  REVEAL_RACE_ERROR,
  causeChain,
  finishedElsewhere,
  planReveal,
  proveScores,
  refreshRecordStep,
  scoreStepDone,
  type PlayerRevealProgress,
  type PublicValuesProof,
  type RecordRevealStep,
  type RevealSnapshot,
  type RevealStep,
  type ScoreRevealState,
} from '@deeppull/fhe-client/node';
import type { Address, Hash, Hex } from 'viem';

import { count } from './output.ts';

/**
 * The season reveal as a resumable run (plan ruling 2): it reads the state, plans only the
 * missing steps with the planner of `@deeppull/fhe-client`, and sends them one by one. Before
 * each step it reads the one fact the step depends on again, so a step somebody else finished
 * in the meantime counts as done. Any failure leaves the chain in a state the next run plans
 * from, so the whole command can simply be run again.
 */

/** One transaction of the reveal, with its arguments. */
export type RevealCall =
  | { readonly kind: 'revealScores' }
  | {
      readonly kind: 'publishScores';
      readonly abiEncodedCleartexts: Hex;
      readonly decryptionProof: Hex;
    }
  | RecordRevealStep;

/** A mined transaction of the reveal. */
export interface MinedCall {
  readonly blockNumber: bigint;
  readonly gasUsed: bigint;
}

/** What the reveal needs from the chain and from the Zama SDK. */
export interface RevealChain {
  readonly readState: () => Promise<ScoreRevealState>;
  /** Every registered player, in registration order. */
  readonly readPlayers: () => Promise<readonly Address[]>;
  readonly readRecordCount: (player: Address) => Promise<bigint>;
  readonly readRevealed: (player: Address) => Promise<bigint>;
  readonly readEarningsHandle: (player: Address) => Promise<Hex>;
  /** Public decryption of several handles with one KMS proof. */
  readonly prove: (handles: readonly Hex[]) => Promise<PublicValuesProof>;
  /** Sends a transaction. A call the contract refuses throws before anything is sent. */
  readonly send: (call: RevealCall) => Promise<Hash>;
  /** Resolves once the transaction is mined. Throws when it reverted. */
  readonly confirm: (hash: Hash) => Promise<MinedCall>;
  /** The custom contract error a failure carries, if any. */
  readonly errorName: (error: unknown) => string | undefined;
}

export interface RevealRunOptions {
  /** Stop after sending this many transactions. Undefined: no limit. */
  readonly maxSteps: number | undefined;
}

export interface RevealOutcome {
  /** True when nothing is left to reveal. */
  readonly complete: boolean;
  /** True when the run stopped at `maxSteps`. */
  readonly stopped: boolean;
  readonly sent: number;
  /** Steps a later run still has to send. */
  readonly remaining: number;
}

/** Records of one batch retried when somebody else keeps moving the same player on first. */
const RACE_ATTEMPTS = 3;

/** Times the runner waits for one transaction, `RECEIPT_TIMEOUT_MS` each, before it gives up. */
const RECEIPT_WAITS = 3;

/** True when waiting for a receipt timed out: the transaction may still be mined. */
function isReceiptTimeout(error: unknown): boolean {
  return causeChain(error).some((link) => link.name === 'WaitForTransactionReceiptTimeoutError');
}

/** Reads everything the planner needs. */
export async function readSnapshot(chain: RevealChain): Promise<RevealSnapshot> {
  const state = await chain.readState();
  const players: PlayerRevealProgress[] = [];
  for (const player of await chain.readPlayers()) {
    const [records, revealed] = await Promise.all([
      chain.readRecordCount(player),
      chain.readRevealed(player),
    ]);
    players.push({ player, records, revealed });
  }
  return { ...state, players };
}

function recordRange(step: RecordRevealStep): string {
  const last = step.fromRecord + BigInt(step.count) - 1n;
  return `records ${count(step.fromRecord)} to ${count(last)} of ${step.player}`;
}

/** The plan in one line per kind of step. */
export function describePlan(snapshot: RevealSnapshot, plan: readonly RevealStep[]): string[] {
  const records = snapshot.players.reduce((sum, player) => sum + player.records, 0n);
  const revealed = snapshot.players.reduce((sum, player) => sum + player.revealed, 0n);
  const batches = plan.filter((step) => step.kind === 'revealRecords').length;
  const scores = snapshot.scoresPublished
    ? 'published'
    : snapshot.scoresRevealed
      ? 'revealed, not published'
      : 'not revealed';
  return [
    `Players: ${count(snapshot.players.length)}. Cast records: ${count(records)}, revealed: ${count(revealed)}. Scores: ${scores}.`,
    plan.length === 0
      ? 'Nothing is left to reveal.'
      : `Steps to send: ${count(plan.length)} (${count(plan.length - batches)} for the scores, ${count(batches)} record batches).`,
  ];
}

/**
 * Runs the reveal until nothing is left, or until `maxSteps` transactions are sent.
 *
 * @param chain The chain and the Zama SDK.
 * @param log Receives one line per event. Lines hold addresses, hashes, and counts only.
 * @param options The run options.
 */
export async function runReveal(
  chain: RevealChain,
  log: (line: string) => void,
  options: RevealRunOptions,
): Promise<RevealOutcome> {
  const snapshot = await readSnapshot(chain);
  const plan = planReveal(snapshot);
  for (const line of describePlan(snapshot, plan)) log(line);

  let sent = 0;
  const budgetLeft = (): boolean => options.maxSteps === undefined || sent < options.maxSteps;

  const sendAndConfirm = async (call: RevealCall, what: string): Promise<void> => {
    const hash = await chain.send(call);
    sent += 1;
    log(`${what}: transaction ${hash} sent.`);
    // A slow block keeps the same transaction waiting: planning again would send the same step
    // at the next nonce, which then reverts out of order.
    for (let wait = 1; ; wait += 1) {
      try {
        const mined = await chain.confirm(hash);
        log(`  Mined in block ${count(mined.blockNumber)}, gas used ${count(mined.gasUsed)}.`);
        return;
      } catch (error) {
        if (!isReceiptTimeout(error) || wait >= RECEIPT_WAITS) throw error;
        log(`  Still waiting for ${hash} to be mined.`);
      }
    }
  };

  /** False when the budget ran out before the step. */
  const runScoreStep = async (kind: 'revealScores' | 'publishScores'): Promise<boolean> => {
    if (scoreStepDone(kind, await chain.readState())) {
      log(
        kind === 'revealScores'
          ? 'The scores are revealed already.'
          : 'The scores are published already.',
      );
      return true;
    }
    if (!budgetLeft()) return false;
    try {
      if (kind === 'revealScores') {
        await sendAndConfirm({ kind }, 'Revealing the scores');
      } else {
        const players = await chain.readPlayers();
        const handles: Hex[] = [];
        for (const player of players) handles.push(await chain.readEarningsHandle(player));
        const proof = await proveScores(handles, chain.prove);
        log(
          `Decrypted the earnings of ${count(proof.sellers)} of ${count(players.length)} players with one KMS proof.`,
        );
        await sendAndConfirm(
          {
            kind,
            abiEncodedCleartexts: proof.abiEncodedCleartexts,
            decryptionProof: proof.decryptionProof,
          },
          'Publishing the scores',
        );
      }
    } catch (error) {
      // A refusal at simulation names its reason; a transaction that reverted at mining does
      // not, so the chain says whether the step is done anyway.
      if (
        !finishedElsewhere(kind, chain.errorName(error)) &&
        !scoreStepDone(kind, await chain.readState())
      ) {
        throw error;
      }
      log('This step is done on chain: somebody else finished it a moment earlier.');
    }
    return true;
  };

  /** False when the budget ran out before the batch. */
  const runRecordStep = async (planned: RecordRevealStep): Promise<boolean> => {
    for (let attempt = 1; ; attempt += 1) {
      const step = refreshRecordStep(planned, await chain.readRevealed(planned.player));
      if (step === undefined) {
        log(`The ${recordRange(planned)} are revealed already.`);
        return true;
      }
      if (!budgetLeft()) return false;
      try {
        await sendAndConfirm(step, `Revealing the ${recordRange(step)}`);
        return true;
      } catch (error) {
        const errorName = chain.errorName(error);
        if (
          finishedElsewhere('revealRecords', errorName) ||
          refreshRecordStep(step, await chain.readRevealed(step.player)) === undefined
        ) {
          log(`The ${recordRange(step)} were revealed by somebody else.`);
          return true;
        }
        if (errorName !== REVEAL_RACE_ERROR || attempt >= RACE_ATTEMPTS) throw error;
        log('Somebody else revealed records of this player meanwhile. Reading again.');
      }
    }
  };

  let stopped = false;
  for (const step of plan) {
    const done =
      step.kind === 'revealRecords' ? await runRecordStep(step) : await runScoreStep(step.kind);
    if (!done) {
      stopped = true;
      break;
    }
  }

  const remaining = planReveal(await readSnapshot(chain)).length;
  if (remaining === 0) {
    log(`The reveal is complete. Transactions sent by this run: ${count(sent)}.`);
  } else if (stopped) {
    log(
      `Stopped after ${count(sent)} transactions as asked. Steps left: ${count(remaining)}. Run the same command again to go on.`,
    );
  } else {
    log(
      `Steps left: ${count(remaining)}. Somebody else is revealing at the same time. Run the same command again.`,
    );
  }
  return { complete: remaining === 0, stopped, sent, remaining };
}
