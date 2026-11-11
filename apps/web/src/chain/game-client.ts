import {
  gameContract,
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

/**
 * Reads from a season instance and sends the gameplay transactions of the session account.
 * Wallet transactions (`register`, `setSession`) go through wagmi, not through this client.
 */

type GameAbi = typeof deepPullGameAbi;
type ReadName = ContractFunctionName<GameAbi, 'view' | 'pure'>;
type WriteName = ContractFunctionName<GameAbi, 'nonpayable' | 'payable'>;

/** Gas one transaction may use on Ethereum networks since the Osaka hardfork (EIP-7825). */
export const TRANSACTION_GAS_CAP = 16_777_216n;

/**
 * The gas limit to send with a transaction. FHE work costs the same whatever the encrypted
 * values are, but the estimate runs against the state of an earlier block, so it gets a
 * quarter of headroom, up to the cap.
 */
export function gasLimitFor(estimate: bigint): bigint {
  const padded = (estimate * 125n) / 100n;
  return padded > TRANSACTION_GAS_CAP ? TRANSACTION_GAS_CAP : padded;
}

export function createGameClient(instance: SeasonInstance, network: GameNetwork) {
  const transport = http(network.chain.rpcUrls.default.http[0]);
  const publicClient = createPublicClient({ chain: network.chain, transport });
  const contract = gameContract(instance);

  const minedReceipt = async (hash: Hash): Promise<TransactionReceipt> => {
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') {
      throw new Error('The transaction was mined and reverted.');
    }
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
      return wallet.writeContract({
        ...call,
        chain: network.chain,
        gas: gasLimitFor(estimate),
      } as WriteContractParameters);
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
     * What the chain says about its time: travel, cooldowns, and intervals are measured in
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
