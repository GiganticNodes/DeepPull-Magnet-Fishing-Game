import type { Hex } from 'viem';

import {
  resumeTransaction,
  runTransaction,
  type TransactionFailure,
  type TransactionMachine,
  type TransactionOutcome,
} from './transaction-machine.ts';

/**
 * The two step purchase of PRD 8.8 as one action. `requestPurchase` takes the price when the
 * encrypted balance covers it and makes one success flag publicly decryptable. The client
 * decrypts the flag and sends `finalizePurchase` with the KMS proof. The pending purchase is
 * public contract state, so a purchase that was interrupted between its steps is found and
 * finished at the next visit.
 */

/** The action name of a purchase in the transaction machine. */
export const PURCHASE_ACTION = 'purchase';

/** A purchase that waits for its finalization, as the contract stores it. */
export interface PendingPurchase {
  readonly purchaseId: bigint;
  readonly sku: number;
  readonly quantity: number;
  /** Handle of the publicly decryptable success flag. */
  readonly okHandle: Hex;
}

/** The decrypted success flag of a purchase with the proof the contract verifies. */
export interface PurchaseProof {
  /** True when the balance covered the price. */
  readonly flag: boolean;
  readonly abiEncodedCleartexts: Hex;
  readonly decryptionProof: Hex;
}

/** What settling a purchase needs from the chain and from the Zama SDK. */
export interface SettleSteps {
  /** The pending purchase of the player, or undefined when there is none. */
  readonly readPending: () => Promise<PendingPurchase | undefined>;
  /** Decrypts the public success flag. */
  readonly prove: (okHandle: Hex) => Promise<PurchaseProof>;
  /** Sends `finalizePurchase` and resolves once it is mined. */
  readonly finalize: (pending: PendingPurchase, proof: PurchaseProof) => Promise<void>;
  readonly describeFailure: (error: unknown) => TransactionFailure;
}

export interface PurchaseSteps extends SettleSteps {
  /** Sends `requestPurchase` and resolves to its hash. */
  readonly request: () => Promise<`0x${string}`>;
  /** Resolves once the request is mined and did not revert. */
  readonly confirm: (hash: `0x${string}`) => Promise<void>;
}

/** A settled purchase. `paid` is false when the balance did not cover the price. */
export interface PurchaseResult {
  readonly sku: number;
  readonly quantity: number;
  readonly paid: boolean;
}

/**
 * Decrypts the success flag of the pending purchase and finalizes it. Resolves to undefined
 * when nothing is pending: somebody else has finalized the purchase already, which anyone may.
 */
async function settle(steps: SettleSteps): Promise<PurchaseResult | undefined> {
  const pending = await steps.readPending();
  if (pending === undefined) return undefined;
  const proof = await steps.prove(pending.okHandle);
  try {
    await steps.finalize(pending, proof);
  } catch (error) {
    // Lost the race against another finalizer: the purchase is settled all the same.
    if (steps.describeFailure(error).code !== 'NoSuchPurchase') throw error;
  }
  return { sku: pending.sku, quantity: pending.quantity, paid: proof.flag };
}

/** Requests a purchase and settles it: one action with one progress. */
export function buy(
  machine: TransactionMachine,
  steps: PurchaseSteps,
): Promise<TransactionOutcome<PurchaseResult | undefined>> {
  return runTransaction(machine, {
    action: PURCHASE_ACTION,
    submit: steps.request,
    confirm: steps.confirm,
    decrypt: () => settle(steps),
    describeFailure: steps.describeFailure,
  });
}

/** Settles a purchase that was requested during an earlier visit. */
export function resumePurchase(
  machine: TransactionMachine,
  steps: SettleSteps,
): Promise<TransactionOutcome<PurchaseResult | undefined>> {
  return resumeTransaction(machine, {
    action: PURCHASE_ACTION,
    decrypt: () => settle(steps),
    describeFailure: steps.describeFailure,
  });
}
