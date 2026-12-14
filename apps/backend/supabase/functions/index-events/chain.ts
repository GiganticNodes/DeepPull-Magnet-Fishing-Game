import { createPublicClient, http, type Address } from 'viem';

import type { RawLog } from './events.ts';

/** What the indexer reads from the chain. */
export interface ChainSource {
  /** The newest block number. */
  head(): Promise<bigint>;
  /** The logs of the contracts in `[fromBlock, toBlock]`, oldest first. */
  logs(addresses: readonly string[], fromBlock: bigint, toBlock: bigint): Promise<RawLog[]>;
  /** The timestamp of a block, in seconds. */
  blockTime(blockNumber: bigint): Promise<bigint>;
}

export interface RpcChainOptions {
  readonly rpcUrl: string;
  /** The longest wait for one RPC request. */
  readonly timeoutMs?: number;
}

const DEFAULT_RPC_TIMEOUT_MS = 10_000;

/**
 * The chain through one JSON-RPC endpoint. viem's own retries are off: the indexer's pager
 * decides what is tried again, so a range refusal is never repeated at the same size.
 */
export function rpcChain(options: RpcChainOptions): ChainSource {
  const client = createPublicClient({
    transport: http(options.rpcUrl, {
      retryCount: 0,
      timeout: options.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS,
    }),
  });
  return {
    head: () => client.getBlockNumber({ cacheTime: 0 }),
    async logs(addresses, fromBlock, toBlock) {
      const found = await client.getLogs({
        address: addresses.map((address) => address as Address),
        fromBlock,
        toBlock,
      });
      const logs: RawLog[] = [];
      for (const log of found) {
        if (log.removed) continue;
        logs.push({
          address: log.address,
          topics: log.topics,
          data: log.data,
          blockNumber: log.blockNumber,
          logIndex: log.logIndex,
          transactionHash: log.transactionHash,
          blockTimestamp: log.blockTimestamp ?? undefined,
        });
      }
      return logs;
    },
    async blockTime(blockNumber) {
      const block = await client.getBlock({ blockNumber });
      return block.timestamp;
    },
  };
}
