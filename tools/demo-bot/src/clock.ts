import type { GameNetwork } from '@deeppull/fhe-client/node';
import { createTestClient, http, type PublicClient } from 'viem';

/**
 * The time the bot plays by. Arrival, the minimum interval between casts, and the cell cooldown
 * are checked by the contract against the timestamp of the block a transaction lands in, so the
 * bot measures them in chain time too, never in the time of its own machine.
 */
export interface ChainClock {
  /** The chain time the next transaction is checked against, in seconds. */
  now(): Promise<number>;
  /** Resolves once `now()` has reached `time`. Rejects when the signal aborts. */
  waitUntil(time: number, signal: AbortSignal): Promise<void>;
  /** True when waits are skipped by advancing the clock of a local node. */
  readonly fastForward: boolean;
}

/** The longest single sleep, so a stop request or a moved clock is noticed in time. */
const MAX_SLEEP_MS = 15_000;

/** A pause that ends early, with an abort error, when the signal aborts. */
export function sleep(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, milliseconds);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * The clock of a chain that makes blocks by itself or on demand. On Sepolia it is the timestamp
 * of the latest block: a transaction sent once that time has passed lands in a later block. A
 * local node mines on demand, so its latest block can be old; there the pending block tells the
 * timestamp the next transaction gets.
 *
 * @param pending Read the pending block (local node) instead of the latest one (Sepolia).
 */
export function blockClock(client: PublicClient, pending: boolean): ChainClock {
  const now = async (): Promise<number> => {
    const block = await client.getBlock({ blockTag: pending ? 'pending' : 'latest' });
    return Number(block.timestamp);
  };
  return {
    now,
    fastForward: false,
    async waitUntil(time, signal) {
      for (let current = await now(); current < time; current = await now()) {
        await sleep(Math.min((time - current) * 1_000, MAX_SLEEP_MS), signal);
      }
    },
  };
}

/** What the bot learns about a node before it advances the node's clock. */
export interface NodeIdentity {
  readonly network: GameNetwork['name'];
  readonly rpcUrl: string;
  readonly chainId: number;
  /** The answer of `web3_clientVersion`. */
  readonly clientVersion: string;
}

/** Chain id of a Hardhat node. */
const HARDHAT_CHAIN_ID = 31_337;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Why the clock of a node must not be advanced, or undefined when it is a local Hardhat node.
 * Every check must pass: the configured network, the chain id, an address on this machine, and
 * a node that says it is Hardhat. Sepolia fails all four.
 */
export function fastForwardRefusal(node: NodeIdentity): string | undefined {
  if (node.network !== 'localhost') return `the network is ${node.network}, not localhost`;
  if (node.chainId !== HARDHAT_CHAIN_ID) return `the chain id is ${node.chainId}, not 31337`;
  if (!URL.canParse(node.rpcUrl) || !LOOPBACK_HOSTS.has(new URL(node.rpcUrl).hostname)) {
    return 'the node does not run on this machine';
  }
  if (!/hardhat/i.test(node.clientVersion)) return 'the node does not report itself as Hardhat';
  return undefined;
}

/** The fast forward clock was asked for where it is not allowed. */
export class FastForwardRefused extends Error {
  constructor(reason: string) {
    super(`Fast forward is for a local Hardhat node only, and ${reason}.`);
    this.name = 'FastForwardRefused';
  }
}

/**
 * A clock for local rehearsals: a wait advances the clock of the node (`evm_increaseTime`) and
 * mines a block, so the bot plays hours of the season in minutes. It is built only after the
 * node passed every check of `fastForwardRefusal`, so it can never touch Sepolia.
 *
 * @throws FastForwardRefused when the node is not a local Hardhat node.
 */
export async function fastForwardClock(
  client: PublicClient,
  network: GameNetwork,
  rpcUrl: string,
): Promise<ChainClock> {
  const identity: NodeIdentity = {
    network: network.name,
    rpcUrl,
    chainId: await client.getChainId(),
    clientVersion: await client.request({ method: 'web3_clientVersion' }),
  };
  const refusal = fastForwardRefusal(identity);
  if (refusal !== undefined) throw new FastForwardRefused(refusal);

  const testClient = createTestClient({
    chain: network.chain,
    mode: 'hardhat',
    transport: http(rpcUrl),
  });
  const now = async (): Promise<number> => {
    const block = await client.getBlock({ blockTag: 'latest' });
    return Number(block.timestamp);
  };
  return {
    now,
    fastForward: true,
    async waitUntil(time, signal) {
      if (signal.aborted) throw signal.reason as Error;
      const current = await now();
      if (current >= time) return;
      await testClient.increaseTime({ seconds: time - current });
      await testClient.mine({ blocks: 1 });
    },
  };
}
