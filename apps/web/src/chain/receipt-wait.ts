import type { Hash } from 'viem';

/**
 * Waits for the receipt of a transaction, and speeds up a transaction of the session key that
 * the network leaves waiting. Sepolia blocks include a transaction with a tiny tip only when a
 * willing validator proposes, so a move now and then waits minutes in the mempool (playtest
 * 2026-12-13: a trip stayed "starting the engine" for about four minutes while other trips took
 * six seconds). After a while the same call is sent again with the same nonce and twice the
 * fees: exactly one of the two is mined, and the receipt of either ends the wait. A wait that
 * still gets nowhere ends with `TransactionStalledError`, which the player reads as a reason to
 * try again, never as silence.
 */

/** The fees of an EIP-1559 transaction, in wei per gas. */
export interface Fees {
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
}

/** A transaction this client sent, with what it takes to send it again faster. */
export interface SentTransaction {
  readonly fees: Fees;
  /** Sends the same call with the same nonce and other fees. Resolves to the new hash. */
  readonly resend: (fees: Fees) => Promise<Hash>;
}

/** The parts of a receipt the wait looks at. */
export interface MinedReceipt {
  readonly status: 'success' | 'reverted';
}

export interface ReceiptWaitOptions {
  /** Pause between two looks for the receipt, in milliseconds. */
  readonly pollMs: number;
  /**
   * When to speed up, in milliseconds after the wait began: one speed up per entry. Only a
   * transaction this client sent can be sped up.
   */
  readonly speedUpAtMs: readonly number[];
  /** When the wait gives up, in milliseconds after it began. */
  readonly giveUpAtMs: number;
}

/** Session key moves: sped up after 30 and 75 seconds, given up after two minutes. */
export const SESSION_RECEIPT_WAIT: ReceiptWaitOptions = {
  pollMs: 3_000,
  speedUpAtMs: [30_000, 75_000],
  giveUpAtMs: 120_000,
};

/** The network did not mine the transaction in time. It may still be mined later. */
export class TransactionStalledError extends Error {
  readonly hash: Hash;

  constructor(hash: Hash) {
    super('The transaction was not mined in time.');
    this.name = 'TransactionStalledError';
    this.hash = hash;
  }
}

export interface ReceiptSource<TReceipt extends MinedReceipt> {
  /** The receipt of a hash, or undefined while it is not mined. May throw on a network error. */
  readonly receipt: (hash: Hash) => Promise<TReceipt | undefined>;
  /** What the network asks for now. */
  readonly currentFees: () => Promise<Fees>;
  /** Milliseconds of some steady clock. */
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
}

/**
 * The fees of a speed up: at least twice the fees of the last try (a replacement needs 10 per
 * cent more on both), and at least what the network asks for now.
 */
export function speedUpFees(last: Fees, current: Fees): Fees {
  const doubledTip = last.maxPriorityFeePerGas * 2n;
  const tip = doubledTip > current.maxPriorityFeePerGas ? doubledTip : current.maxPriorityFeePerGas;
  const atLeastTip = tip > 0n ? tip : 1n;
  const doubledCap = last.maxFeePerGas * 2n;
  const currentCap = current.maxFeePerGas + atLeastTip;
  const cap = doubledCap > currentCap ? doubledCap : currentCap;
  return { maxFeePerGas: cap > atLeastTip ? cap : atLeastTip, maxPriorityFeePerGas: atLeastTip };
}

/**
 * Resolves to the receipt of `hash`, or of a speed up of it. Throws `TransactionStalledError`
 * when no receipt came by `giveUpAtMs`. A reverted receipt is returned as it is: the caller
 * decides what a revert means.
 */
export async function waitForReceipt<TReceipt extends MinedReceipt>(
  source: ReceiptSource<TReceipt>,
  hash: Hash,
  sent: SentTransaction | undefined,
  options: ReceiptWaitOptions,
): Promise<TReceipt> {
  const began = source.now();
  /** Every hash of the call, the first one included. */
  const hashes: Hash[] = [hash];
  let fees = sent?.fees;
  let speedUps = 0;
  for (;;) {
    // The newest try first: once sped up, it is the one most likely mined.
    for (const candidate of [...hashes].reverse()) {
      const receipt = await source.receipt(candidate).catch(() => undefined);
      if (receipt !== undefined) return receipt;
    }
    const elapsed = source.now() - began;
    if (elapsed >= options.giveUpAtMs) throw new TransactionStalledError(hash);
    const due = options.speedUpAtMs[speedUps];
    if (sent !== undefined && fees !== undefined && due !== undefined && elapsed >= due) {
      speedUps += 1;
      try {
        const faster = speedUpFees(fees, await source.currentFees());
        hashes.push(await sent.resend(faster));
        fees = faster;
      } catch {
        // The first try was mined meanwhile (the nonce is used), or the key cannot pay the
        // higher fees: the wait goes on for the hashes already sent.
      }
    }
    const left = options.giveUpAtMs - (source.now() - began);
    await source.sleep(Math.max(0, Math.min(options.pollMs, left)));
  }
}
