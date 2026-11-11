import { deepPullGameAbi, type GameNetwork, type SeasonInstance } from '@deeppull/fhe-client/node';
import {
  BaseError,
  ContractFunctionRevertedError,
  createWalletClient,
  http,
  parseEventLogs,
  zeroAddress,
  type ContractFunctionArgs,
  type ContractFunctionName,
  type EstimateContractGasParameters,
  type Hash,
  type Hex,
  type LocalAccount,
  type PublicClient,
  type TransactionReceipt,
  type WriteContractParameters,
} from 'viem';

import type { RawPlayer, SeasonFacts } from './facts.ts';

/**
 * Reads and transactions of one wallet against one season instance. The wallet sends every
 * gameplay transaction itself: the contract accepts the wallet as `msg.sender` for every
 * function a session key may call, so the bot needs no session key.
 */

type GameAbi = typeof deepPullGameAbi;
type WriteName = ContractFunctionName<GameAbi, 'nonpayable' | 'payable'>;
type WriteArgs<TName extends WriteName> = ContractFunctionArgs<
  GameAbi,
  'nonpayable' | 'payable',
  TName
>;

/** Gas one transaction may use on Ethereum networks since the Osaka hardfork (EIP-7825). */
export const TRANSACTION_GAS_CAP = 16_777_216n;

/** How long the bot waits for a transaction to be mined before it gives up on the move. */
const RECEIPT_TIMEOUT_MS = 10 * 60_000;

/**
 * The gas limit to send. The estimate runs against the state of an earlier block, and in the
 * shared lake another player can change that state first, so it gets a quarter of headroom.
 */
export function paddedGas(estimate: bigint): bigint {
  const padded = (estimate * 125n) / 100n;
  return padded > TRANSACTION_GAS_CAP ? TRANSACTION_GAS_CAP : padded;
}

/** A custom error of the game contract: its name and arguments are public facts. */
export interface Revert {
  readonly name: string;
  readonly args: readonly unknown[];
}

/** The custom error a call reverted with, or undefined for any other failure. */
export function revertOf(error: unknown): Revert | undefined {
  if (!(error instanceof BaseError)) return undefined;
  const reverted = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
  if (!(reverted instanceof ContractFunctionRevertedError)) return undefined;
  const name = reverted.data?.errorName;
  return name === undefined ? undefined : { name, args: reverted.data?.args ?? [] };
}

/** A transaction was mined and reverted. The chain gives no reason for it. */
export class MinedRevertError extends Error {
  readonly hash: Hash;

  constructor(hash: Hash) {
    super(`Transaction ${hash} was mined and reverted.`);
    this.name = 'MinedRevertError';
    this.hash = hash;
  }
}

/** The public fields of a cast record and its encrypted handles. */
export interface RecordRead {
  readonly lakeId: number;
  readonly cellIndex: number;
  readonly toolClass: number;
  readonly vehicleClass: number;
  readonly capacityGrams: number;
  readonly cargoEpoch: number;
  readonly timestamp: number;
  readonly opened: boolean;
  readonly result: Hex;
  readonly outcome: Hex;
}

/** The encrypted values of a player, as handles. */
export interface SecretHandles {
  readonly coins: Hex;
  readonly maps: Hex;
  /** Per vehicle, slot 0 is class 1. */
  readonly cargoGrams: readonly Hex[];
  readonly cargoValue: readonly Hex[];
}

/** A purchase that waits for the KMS proof of its success flag. */
export interface PendingPurchase {
  readonly purchaseId: bigint;
  readonly sku: number;
  readonly quantity: number;
  readonly ok: Hex;
}

export type Game = ReturnType<typeof createGame>;

/**
 * @param publicClient Reads, gas estimates, and receipts.
 * @param account The wallet. It signs locally; its key never leaves the process.
 */
export function createGame(
  instance: SeasonInstance,
  network: GameNetwork,
  publicClient: PublicClient,
  account: LocalAccount,
) {
  const contract = { address: instance.game, abi: deepPullGameAbi } as const;
  const player = account.address;
  const wallet = createWalletClient({ account, chain: network.chain, transport: http() });

  return {
    address: player,

    async season(): Promise<SeasonFacts> {
      const [start, end, , paused] = await publicClient.readContract({
        ...contract,
        functionName: 'season',
      });
      return { start: Number(start), end: Number(end), paused };
    },

    async player(): Promise<RawPlayer> {
      return publicClient.readContract({ ...contract, functionName: 'getPlayer', args: [player] });
    },

    async secretHandles(): Promise<SecretHandles> {
      const [coins, maps, ...cargo] = await Promise.all([
        publicClient.readContract({ ...contract, functionName: 'coinsOf', args: [player] }),
        publicClient.readContract({ ...contract, functionName: 'mapCountOf', args: [player] }),
        ...[1, 2, 3, 4].map((vehicleClass) =>
          publicClient.readContract({
            ...contract,
            functionName: 'cargoOf',
            args: [player, vehicleClass],
          }),
        ),
      ]);
      return {
        coins,
        maps,
        cargoGrams: cargo.map(([grams]) => grams),
        cargoValue: cargo.map(([, value]) => value),
      };
    },

    async pendingPurchase(): Promise<PendingPurchase | undefined> {
      const [exists, purchaseId, sku, quantity, ok] = await publicClient.readContract({
        ...contract,
        functionName: 'pendingPurchaseOf',
        args: [player],
      });
      return exists ? { purchaseId, sku, quantity, ok } : undefined;
    },

    async recordCount(): Promise<bigint> {
      return publicClient.readContract({
        ...contract,
        functionName: 'recordCount',
        args: [player],
      });
    },

    async record(recordId: bigint): Promise<RecordRead> {
      const record = await publicClient.readContract({
        ...contract,
        functionName: 'getRecord',
        args: [player, recordId],
      });
      return {
        lakeId: record.lakeId,
        cellIndex: record.cellIndex,
        toolClass: record.toolClass,
        vehicleClass: record.vehicleClass,
        capacityGrams: record.capacityGrams,
        cargoEpoch: record.cargoEpoch,
        timestamp: Number(record.timestamp),
        opened: record.opened,
        result: record.result,
        outcome: record.outcome,
      };
    },

    /**
     * When a cell was last cast, by anyone sharing its lakebed. A private lake belongs to the
     * player; the shared lake is stored under the zero address.
     *
     * @returns The time, or undefined when the cell was never touched.
     */
    async cellLastCastAt(
      lakeId: number,
      cell: number,
      shared: boolean,
    ): Promise<number | undefined> {
      const [generated, lastCastAt] = await publicClient.readContract({
        ...contract,
        functionName: 'cellStatus',
        args: [shared ? zeroAddress : player, lakeId, cell],
      });
      return generated ? Number(lastCastAt) : undefined;
    },

    async balance(): Promise<bigint> {
      return publicClient.getBalance({ address: player });
    },

    /**
     * Sends a transaction from the wallet and waits until it is mined. The gas estimate runs
     * the call first, so a move the rules refuse fails here with its contract error and costs
     * nothing.
     *
     * @throws MinedRevertError when the transaction was mined and reverted.
     */
    async send<TName extends WriteName>(
      functionName: TName,
      args: WriteArgs<TName>,
    ): Promise<TransactionReceipt> {
      const call = { ...contract, functionName, args, account };
      const estimate = await publicClient.estimateContractGas(
        call as EstimateContractGasParameters,
      );
      const hash = await wallet.writeContract({
        ...call,
        chain: network.chain,
        gas: paddedGas(estimate),
      } as WriteContractParameters);
      const receipt = await publicClient.waitForTransactionReceipt({
        hash,
        timeout: RECEIPT_TIMEOUT_MS,
      });
      if (receipt.status !== 'success') throw new MinedRevertError(hash);
      return receipt;
    },
  };
}

/** The id of the cast record a `cast` transaction appended. */
export function castRecordId(receipt: Pick<TransactionReceipt, 'logs'>): bigint {
  const [event] = parseEventLogs({ abi: deepPullGameAbi, eventName: 'Cast', logs: receipt.logs });
  if (event === undefined) throw new Error('The cast emitted no Cast event.');
  return event.args.recordId;
}

/** The public success flag a `finalizePurchase` transaction emitted. */
export function purchaseSuccess(receipt: Pick<TransactionReceipt, 'logs'>): boolean | undefined {
  const [event] = parseEventLogs({
    abi: deepPullGameAbi,
    eventName: 'PurchaseFinalized',
    logs: receipt.logs,
  });
  return event?.args.success;
}
