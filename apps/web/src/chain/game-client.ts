import {
  TRANSACTION_GAS_CAP,
  gameContract,
  gasLimitFor,
  type GameNetwork,
  type SeasonInstance,
  type deepPullGameAbi,
} from '@deeppull/fhe-client';
import {
  createPublicClient,
  createWalletClient,
  http,
  type Account,
  type ContractFunctionArgs,
  type ContractFunctionName,
  type ContractFunctionReturnType,
  type EstimateContractGasParameters,
  type Hash,
  type ReadContractParameters,
  type TransactionReceipt,
  type WriteContractParameters,
} from 'viem';

import type { ClockReading } from '../lib/time.ts';
import { readUntil } from './read-until.ts';
import {
  SESSION_RECEIPT_WAIT,
  waitForReceipt,
  type Fees,
  type SentTransaction,
} from './receipt-wait.ts';
import { replayRevert } from './revert-reason.ts';

/**
 * Reads from a season instance and sends the gameplay transactions of the session account.
 * Wallet transactions (`register`, `setSession`) go through wagmi, not through this client.
 */

type GameAbi = typeof deepPullGameAbi;
type ReadName = ContractFunctionName<GameAbi, 'view' | 'pure'>;
type WriteName = ContractFunctionName<GameAbi, 'nonpayable' | 'payable'>;

// The gas rules are shared with the Node scripts of `@deeppull/season-ops`.
export { TRANSACTION_GAS_CAP, gasLimitFor };

/** Reads of the block number after a receipt, until the endpoint shows the receipt's block. */
const CATCH_UP_READS = 4;

export function createGameClient(instance: SeasonInstance, network: GameNetwork) {
  const transport = http(network.chain.rpcUrls.default.http[0]);
  const publicClient = createPublicClient({ chain: network.chain, transport });
  const contract = gameContract(instance);

  /** Transactions of the session key on their way, by hash: what a speed up needs. */
  const sent = new Map<Hash, SentTransaction>();

  /** The receipt of a session key move, sped up when the network leaves it waiting. */
  const ownReceipt = (hash: Hash, own: SentTransaction): Promise<TransactionReceipt> =>
    waitForReceipt(
      {
        receipt: (candidate) =>
          publicClient.getTransactionReceipt({ hash: candidate }).catch(() => undefined),
        currentFees: async (): Promise<Fees> => {
          const fees = await publicClient.estimateFeesPerGas();
          return {
            maxFeePerGas: fees.maxFeePerGas,
            maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
          };
        },
        now: () => performance.now(),
        sleep: (ms) =>
          new Promise((resolve) => {
            setTimeout(resolve, ms);
          }),
      },
      hash,
      own,
      SESSION_RECEIPT_WAIT,
    );

  const minedReceipt = async (hash: Hash): Promise<TransactionReceipt> => {
    const own = sent.get(hash);
    let receipt: TransactionReceipt;
    try {
      // A wallet transaction keeps viem's wait, which follows a speed up the wallet sends.
      receipt =
        own === undefined
          ? await publicClient.waitForTransactionReceipt({ hash })
          : await ownReceipt(hash, own);
    } finally {
      sent.delete(hash);
    }
    if (receipt.status !== 'success') {
      // The custom error, read by running the call again on its block (`revert-reason.ts`).
      const reverted = await replayRevert(publicClient, contract, receipt);
      throw reverted instanceof Error
        ? reverted
        : new Error('The transaction was mined and reverted.');
    }
    // A load balanced endpoint may answer the next read from a node one block behind the
    // receipt: the reads that follow a move wait until it shows the receipt's block.
    await readUntil(
      () => publicClient.getBlockNumber({ cacheTime: 0 }).catch(() => receipt.blockNumber),
      (block) => block >= receipt.blockNumber,
      { attempts: CATCH_UP_READS },
    );
    return receipt;
  };

  return {
    contract,
    publicClient,

    /** Calls a view function of the game. */
    read<TName extends ReadName>(
      functionName: TName,
      args: ContractFunctionArgs<GameAbi, 'view' | 'pure', TName>,
    ): Promise<ContractFunctionReturnType<GameAbi, 'view' | 'pure', TName>> {
      return publicClient.readContract({
        ...contract,
        functionName,
        args,
      } as ReadContractParameters) as Promise<
        ContractFunctionReturnType<GameAbi, 'view' | 'pure', TName>
      >;
    },

    /**
     * Sends a gameplay transaction from the session account. The gas estimate runs the call
     * first, so a move the rules refuse fails here with its contract error and costs nothing.
     */
    async write<TName extends WriteName>(
      account: Account,
      functionName: TName,
      args: ContractFunctionArgs<GameAbi, 'nonpayable' | 'payable', TName>,
    ): Promise<Hash> {
      const call = { ...contract, functionName, args, account };
      const estimate = await publicClient.estimateContractGas(
        call as EstimateContractGasParameters,
      );
      const wallet = createWalletClient({ account, chain: network.chain, transport });
      // The nonce and the fees are fixed here, so a move the network leaves waiting can be
      // sent again with the same nonce and higher fees (`receipt-wait.ts`).
      const [nonce, estimated] = await Promise.all([
        publicClient.getTransactionCount({ address: account.address, blockTag: 'pending' }),
        publicClient.estimateFeesPerGas(),
      ]);
      const send = (fees: Fees): Promise<Hash> =>
        wallet.writeContract({
          ...call,
          chain: network.chain,
          gas: gasLimitFor(estimate),
          nonce,
          maxFeePerGas: fees.maxFeePerGas,
          maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
        } as WriteContractParameters);
      const fees: Fees = {
        maxFeePerGas: estimated.maxFeePerGas,
        maxPriorityFeePerGas: estimated.maxPriorityFeePerGas,
      };
      const hash = await send(fees);
      sent.set(hash, { fees, resend: send });
      return hash;
    },

    /** Resolves to the receipt once a transaction is mined. Throws when it reverted. */
    receipt: minedReceipt,

    /** Resolves once a transaction is mined. Throws when it reverted. */
    async confirm(hash: Hash): Promise<void> {
      await minedReceipt(hash);
    },

    /** The timestamp of the latest block in seconds. */
    async chainTime(): Promise<number> {
      const block = await publicClient.getBlock({ blockTag: 'latest' });
      return Number(block.timestamp);
    },

    /**
     * What the chain says about its time: travel, recharges, and intervals are measured in
     * it. A local node may run ahead of every clock, and it reports the timestamp its next
     * block would carry through its pending block.
     */
    async clock(): Promise<ClockReading> {
      const latest = await publicClient.getBlock({ blockTag: 'latest' });
      const reading = { latest: Number(latest.timestamp), next: undefined };
      if (network.encrypted) return reading;
      try {
        const pending = await publicClient.getBlock({ blockTag: 'pending' });
        return { ...reading, next: Number(pending.timestamp) };
      } catch {
        // A node without a pending block: the latest block is the guide.
        return reading;
      }
    },
  };
}

export type GameClient = ReturnType<typeof createGameClient>;
