import { createTestClient, http, type PublicClient } from 'viem';

import { contractErrorName } from './transactions.ts';
import type { NetworkName } from './networks.ts';

/**
 * Rules every Node script of the repository shares: how long to wait for a receipt, how an
 * error becomes a printable line without a secret in it, and when a script may move the clock
 * of a node. One copy, so a fix lands everywhere at once.
 */

/** How long a script waits for its transaction to be mined before it stops waiting. */
export const RECEIPT_TIMEOUT_MS = 10 * 60_000;

const URL_PATTERN = /\b(?:https?|wss?):\/\/\S+/gi;
const REDACTED = '[redacted]';

/**
 * Removes what must never be printed: every URL (an RPC address often holds an API key) and
 * every given secret of at least 8 characters.
 */
export function redactForLog(text: string, secrets: readonly (string | undefined)[] = []): string {
  let safe = text;
  for (const secret of secrets) {
    if (secret !== undefined && secret.length >= 8) safe = safe.replaceAll(secret, REDACTED);
  }
  return safe.replace(URL_PATTERN, '<url>');
}

interface MessageLike {
  readonly shortMessage?: unknown;
  readonly message?: unknown;
}

/**
 * One printable line about a failure: the contract error when the call reverted with one,
 * otherwise the first line of the short message of viem, with URLs and secrets removed.
 */
export function describeScriptError(
  error: unknown,
  secrets: readonly (string | undefined)[] = [],
): string {
  const errorName = contractErrorName(error);
  if (errorName !== undefined) return `The contract refused the call with ${errorName}.`;
  if (typeof error !== 'object' || error === null) return 'Unknown error.';
  const { shortMessage, message } = error as MessageLike;
  const text =
    typeof shortMessage === 'string' && shortMessage !== ''
      ? shortMessage
      : typeof message === 'string'
        ? message
        : 'Unknown error.';
  return redactForLog(text.split('\n')[0] ?? '', secrets).trim();
}

/** What a script learns about a node before it moves the node's clock. */
export interface NodeIdentity {
  readonly network: NetworkName;
  readonly rpcUrl: string;
  readonly chainId: number;
  /** The answer of `web3_clientVersion`. */
  readonly clientVersion: string;
}

/** Chain id of a Hardhat node. */
export const HARDHAT_CHAIN_ID = 31_337;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Why the clock of a node must not be moved, or undefined when it is a local Hardhat node. Every
 * check must pass: the configured network, the chain id, an address on this machine, and a node
 * that says it is Hardhat. Sepolia fails all four.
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

/** A script asked to move the clock of a node where that is not allowed. */
export class FastForwardRefused extends Error {
  constructor(reason: string) {
    super(`Moving the clock is for a local Hardhat node only, and ${reason}.`);
    this.name = 'FastForwardRefused';
  }
}

/** Reads what `fastForwardRefusal` checks. */
export async function readNodeIdentity(
  client: PublicClient,
  network: NetworkName,
  rpcUrl: string,
): Promise<NodeIdentity> {
  return {
    network,
    rpcUrl,
    chainId: await client.getChainId(),
    clientVersion: await client.request({ method: 'web3_clientVersion' }),
  };
}

/**
 * Moves the clock of a local Hardhat node forward and mines a block, after every check of
 * `fastForwardRefusal` passed.
 *
 * @throws FastForwardRefused when the node is not a local Hardhat node.
 */
export async function advanceLocalClock(
  client: PublicClient,
  network: NetworkName,
  rpcUrl: string,
  seconds: number,
): Promise<void> {
  const refusal = fastForwardRefusal(await readNodeIdentity(client, network, rpcUrl));
  if (refusal !== undefined) throw new FastForwardRefused(refusal);
  if (seconds <= 0) return;
  const testClient = createTestClient({
    chain: client.chain,
    mode: 'hardhat',
    transport: http(rpcUrl),
  });
  await testClient.increaseTime({ seconds });
  await testClient.mine({ blocks: 1 });
}
