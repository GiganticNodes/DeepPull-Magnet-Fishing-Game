import {
  RECEIPT_TIMEOUT_MS,
  advanceLocalClock,
  deepPullGameAbi,
  gameNetwork,
  gasLimitFor,
  getSeasonInstance,
  type GameNetwork,
} from '@deeppull/fhe-client/node';
import {
  createPublicClient,
  createWalletClient,
  http,
  type Account,
  type Address,
  type ContractFunctionArgs,
  type ContractFunctionName,
  type ContractFunctionReturnType,
  type EstimateContractGasParameters,
  type Hash,
  type PublicClient,
  type ReadContractParameters,
  type TransactionReceipt,
  type WriteContractParameters,
} from 'viem';

import type { Signer } from './accounts.ts';
import type { CommonOptions } from './options.ts';

/**
 * One season instance as the scripts see it: where it lives, its fixed parameters, typed reads
 * and writes, and the chain clock.
 */

type GameAbi = typeof deepPullGameAbi;
type ReadName = ContractFunctionName<GameAbi, 'view' | 'pure'>;
export type WriteName = ContractFunctionName<GameAbi, 'nonpayable' | 'payable'>;
export type WriteArgs<TName extends WriteName> = ContractFunctionArgs<
  GameAbi,
  'nonpayable' | 'payable',
  TName
>;

/** A transaction a script is about to send: the call and its padded gas limit. */
export interface PreparedWrite<TName extends WriteName = WriteName> {
  readonly account: Account;
  readonly functionName: TName;
  readonly args: ContractFunctionArgs<GameAbi, 'nonpayable' | 'payable', TName>;
  readonly value: bigint | undefined;
  readonly gas: bigint;
}

export interface SeasonContext {
  readonly network: GameNetwork;
  /** How the season is named in the output: `season live on sepolia` or `game 0x... on sepolia`. */
  readonly label: string;
  readonly game: Address;
  /** First second of the season, Unix time. */
  readonly seasonStart: number;
  /** First second after the season, Unix time. */
  readonly seasonEnd: number;
  readonly playerCap: number;
  readonly publicClient: PublicClient;
  read<TName extends ReadName>(
    functionName: TName,
    args: ContractFunctionArgs<GameAbi, 'view' | 'pure', TName>,
  ): Promise<ContractFunctionReturnType<GameAbi, 'view' | 'pure', TName>>;
  /** Runs the call against the chain and pads its gas. A call the rules refuse throws here. */
  prepare<TName extends WriteName>(
    account: Account,
    functionName: TName,
    args: ContractFunctionArgs<GameAbi, 'nonpayable' | 'payable', TName>,
    value?: bigint,
  ): Promise<PreparedWrite<TName>>;
  send<TName extends WriteName>(prepared: PreparedWrite<TName>): Promise<Hash>;
  /** Sends ETH without calling anything, for example gas money to a session key. */
  transfer(from: Account, to: Address, value: bigint): Promise<Hash>;
  /** Resolves to the receipt once the transaction is mined. Throws when it reverted. */
  mined(hash: Hash): Promise<TransactionReceipt>;
  /** The timestamp of the latest block. */
  chainTime(): Promise<number>;
  /**
   * The earliest timestamp the next transaction can carry. On Sepolia that is the latest block:
   * the next one comes later. A local node mines a block only when a transaction arrives, so
   * its pending block tells.
   */
  nextBlockTime(): Promise<number>;
  /** Local node only: moves the clock forward and mines a block. */
  advanceClock(seconds: number): Promise<void>;
}

/** The deployed season a set of options names, checked against the chain. */
export async function openSeason(options: CommonOptions, signer: Signer): Promise<SeasonContext> {
  const network = gameNetwork(options.network, signer.rpcUrl);
  // Without a URL, the transport uses the RPC endpoint of the chain, which `gameNetwork` sets.
  const transport = http();
  const rpcUrl = network.chain.rpcUrls.default.http[0] ?? '';
  const publicClient = createPublicClient({ chain: network.chain, transport });

  const chainId = await publicClient.getChainId();
  if (chainId !== network.chain.id) {
    throw new Error(
      `The RPC endpoint serves chain ${chainId}, not ${network.name} (${network.chain.id}).`,
    );
  }

  const { target } = options;
  const recorded =
    target.kind === 'season' ? getSeasonInstance(target.season, network.name) : undefined;
  if (target.kind === 'season' && recorded === undefined) {
    throw new Error(
      `Season ${target.season} on ${network.name} is not recorded in @deeppull/fhe-client. ` +
        `Deploy it, then run pnpm build so the bindings read packages/contracts/deployments/${network.name}/${target.season}.json.`,
    );
  }
  const game = recorded?.game ?? (target.kind === 'game' ? target.game : undefined);
  if (game === undefined) throw new Error('No game address to work on.');

  const code = await publicClient.getCode({ address: game });
  if (code === undefined || code === '0x') {
    throw new Error(`No contract is deployed at ${game} on ${network.name}.`);
  }

  const contract = { address: game, abi: deepPullGameAbi } as const;
  const [seasonStart, seasonEnd, playerCap] = await publicClient.readContract({
    ...contract,
    functionName: 'season',
  });
  if (recorded !== undefined && BigInt(recorded.seasonEnd) !== seasonEnd) {
    throw new Error(
      `The bindings of season ${recorded.season} are out of date. Run pnpm build and try again.`,
    );
  }

  const label =
    target.kind === 'season'
      ? `season ${target.season} on ${network.name}`
      : `game ${game} on ${network.name}`;

  return {
    network,
    label,
    game,
    seasonStart: Number(seasonStart),
    seasonEnd: Number(seasonEnd),
    playerCap,
    publicClient,

    read(functionName, args) {
      return publicClient.readContract({
        ...contract,
        functionName,
        args,
      } as ReadContractParameters) as never;
    },

    async prepare(account, functionName, args, value) {
      const call = {
        ...contract,
        functionName,
        args,
        account,
        ...(value === undefined ? {} : { value }),
      };
      const estimate = await publicClient.estimateContractGas(
        call as EstimateContractGasParameters,
      );
      return { account, functionName, args, value, gas: gasLimitFor(estimate) };
    },

    send(prepared) {
      const wallet = createWalletClient({
        account: prepared.account,
        chain: network.chain,
        transport,
      });
      const call = {
        ...contract,
        functionName: prepared.functionName,
        args: prepared.args,
        account: prepared.account,
        chain: network.chain,
        gas: prepared.gas,
        ...(prepared.value === undefined ? {} : { value: prepared.value }),
      };
      return wallet.writeContract(call as WriteContractParameters);
    },

    transfer(from, to, value) {
      const wallet = createWalletClient({ account: from, chain: network.chain, transport });
      return wallet.sendTransaction({ account: from, chain: network.chain, to, value });
    },

    async mined(hash) {
      const receipt = await publicClient.waitForTransactionReceipt({
        hash,
        timeout: RECEIPT_TIMEOUT_MS,
      });
      if (receipt.status !== 'success') {
        throw new Error(`Transaction ${hash} was mined and reverted.`);
      }
      return receipt;
    },

    async chainTime() {
      const block = await publicClient.getBlock({ blockTag: 'latest' });
      return Number(block.timestamp);
    },

    async nextBlockTime() {
      const latest = await publicClient.getBlock({ blockTag: 'latest' });
      if (network.encrypted) return Number(latest.timestamp);
      try {
        const pending = await publicClient.getBlock({ blockTag: 'pending' });
        return Number(pending.timestamp);
      } catch {
        // A node without a pending block: the latest block is the guide.
        return Number(latest.timestamp);
      }
    },

    async advanceClock(seconds) {
      // The same four checks as the demo bot: network, chain id, a node on this machine, and
      // a node that says it is Hardhat.
      await advanceLocalClock(publicClient, network.name, rpcUrl, seconds);
    },
  };
}

/** Seconds between two looks at the clock while a script waits. */
const CLOCK_POLL_MS = { sepolia: 4_000, localhost: 1_000 } as const;

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/**
 * Waits until the next transaction can carry at least the given timestamp. With the fast clock
 * of a local rehearsal the clock is moved instead.
 */
export async function waitForChainTime(
  season: SeasonContext,
  target: number,
  fastClock: boolean,
): Promise<void> {
  for (;;) {
    const now = await season.nextBlockTime();
    if (now >= target) return;
    if (fastClock) {
      await season.advanceClock(target - now);
    } else {
      await sleep(CLOCK_POLL_MS[season.network.name]);
    }
  }
}

/** A Unix time in seconds as an ISO date and time, for the output. */
export function isoTime(seconds: number): string {
  return new Date(seconds * 1_000).toISOString().replace('.000Z', 'Z');
}
