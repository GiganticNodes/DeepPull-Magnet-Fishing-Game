import type { GameNetwork } from '@deeppull/fhe-client';
import { createWalletClient, http, type Hash } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';

import { describeFailure } from './errors.ts';
import type { GameClient } from './game-client.ts';
import type { TransactionFailure } from './transaction-machine.ts';

/**
 * The gas money of the session key (PRD 13.4): what the wallet needs before it can fund a key,
 * and what a key sends back with "Return unused gas". The return is a plain transfer signed
 * by the session key itself, so it needs no wallet popup. It touches no game state.
 */

/** Gas of a plain transfer to an account without code. */
export const PLAIN_TRANSFER_GAS = 21_000n;

/**
 * The fee cap of the return is the estimated fee per gas times this factor, so that a fee
 * that rises before the block still fits. The node only charges the fee of the block; what
 * the cap reserves above it stays with the session key as dust.
 */
export const RETURN_FEE_FACTOR = 2n;

/** The fees per gas of an EIP-1559 transaction. */
export interface FeesPerGas {
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
}

/** A transfer of the unused gas money back to the wallet. */
export interface GasReturn extends FeesPerGas {
  /** What the wallet receives, in wei. */
  readonly value: bigint;
  readonly gas: bigint;
}

/**
 * The transfer that empties the session key: its balance less the most the transfer can cost.
 * Undefined when what is left would be no more than that cost: such a return is not worth it.
 *
 * @param balance The balance of the session key, in wei.
 * @param gas The gas limit of the transfer.
 * @param fees The estimated fees per gas. The cap gets the margin of `RETURN_FEE_FACTOR`.
 */
export function planGasReturn(
  balance: bigint,
  gas: bigint,
  fees: FeesPerGas,
): GasReturn | undefined {
  const maxFeePerGas = fees.maxFeePerGas * RETURN_FEE_FACTOR;
  const highestCost = gas * maxFeePerGas;
  const value = balance - highestCost;
  if (value <= highestCost) return undefined;
  const maxPriorityFeePerGas =
    fees.maxPriorityFeePerGas > maxFeePerGas ? maxFeePerGas : fees.maxPriorityFeePerGas;
  return { value, gas, maxFeePerGas, maxPriorityFeePerGas };
}

/** Whether a wallet can afford to set up a session key (PRD 8.19, step 2). */
export interface SessionFundsCheck {
  /** Gas money for the key plus the gas of the transaction, in wei. */
  readonly needed: bigint;
  /** The gas of the transaction alone, in wei. */
  readonly gasCost: bigint;
  readonly enough: boolean;
}

/**
 * Checks the wallet balance against what `register` or `setSession` takes from it: the gas
 * money it forwards to the session key and the gas of the transaction itself.
 */
export function checkSessionFunds(input: {
  /** The wallet balance, in wei. */
  readonly balance: bigint;
  /** ETH forwarded to the session key, in wei. */
  readonly gasMoney: bigint;
  /** Gas budgeted for the transaction. */
  readonly gasBudget: bigint;
  /** The current gas price, in wei. */
  readonly gasPrice: bigint;
}): SessionFundsCheck {
  const gasCost = input.gasBudget * input.gasPrice;
  const needed = input.gasMoney + gasCost;
  return { needed, gasCost, enough: input.balance >= needed };
}

/** The session key holds too little to be worth sending back. */
export class NothingToReturnError extends Error {
  constructor() {
    super('The session key holds too little gas money to send back.');
    this.name = 'NothingToReturnError';
  }
}

/** The failure code of a return that had nothing worth sending. */
export const NOTHING_TO_RETURN = 'NothingToReturn';

/** Turns what a return threw into a reason for the player. */
export function describeReturnFailure(error: unknown): TransactionFailure {
  if (error instanceof NothingToReturnError) {
    return { code: NOTHING_TO_RETURN, message: error.message };
  }
  return describeFailure(error);
}

/** A return that was sent: its transaction and what the wallet receives. */
export interface SentGasReturn {
  readonly hash: Hash;
  readonly value: bigint;
}

/**
 * Sends the unused gas money of the session key back to the wallet. The session key signs:
 * no wallet popup.
 *
 * @throws NothingToReturnError when the balance is not worth a transfer.
 */
export async function returnUnusedGas(input: {
  readonly network: GameNetwork;
  readonly client: GameClient;
  readonly account: PrivateKeyAccount;
  readonly wallet: `0x${string}`;
}): Promise<SentGasReturn> {
  const { network, client, account, wallet } = input;
  const [balance, gas, fees] = await Promise.all([
    client.publicClient.getBalance({ address: account.address }),
    // A wallet with code may need more than a plain transfer: ask the node.
    client.publicClient.estimateGas({ account, to: wallet, value: 1n }),
    client.publicClient.estimateFeesPerGas(),
  ]);
  const plan = planGasReturn(balance, gas, fees);
  if (plan === undefined) throw new NothingToReturnError();
  const sender = createWalletClient({
    account,
    chain: network.chain,
    transport: http(network.chain.rpcUrls.default.http[0]),
  });
  const hash = await sender.sendTransaction({
    to: wallet,
    value: plan.value,
    gas: plan.gas,
    maxFeePerGas: plan.maxFeePerGas,
    maxPriorityFeePerGas: plan.maxPriorityFeePerGas,
  });
  return { hash, value: plan.value };
}
