import { parseAbi, type Address, type PublicClient } from 'viem';

/**
 * The HCU limits in force on a chain, read from the protocol contracts themselves.
 *
 * FHEVM v0.12 added per block HCU metering: the `HCULimit` contract enforces configurable per
 * block, per transaction, and per transaction depth limits, and a whitelist lets some callers
 * bypass the block limit (https://docs.zama.org/protocol/changelog). The documentation gives no
 * value for the block limit (https://docs.zama.org/protocol/solidity-guides/development-guide/hcu
 * publishes the two per transaction limits only), so the value is read on chain.
 *
 * The path starts at the ACL address of the chain preset of `@zama-fhe/sdk` and follows the
 * getters of the host contracts, as `@fhevm/host-contracts-cleartext` 0.13.1 declares them:
 * `ACL.getFHEVMExecutorAddress()`, `FHEVMExecutor.getHCULimitAddress()`, and on `HCULimit`
 * (`src/contracts/HCULimit.sol`) `getGlobalHCUCapPerBlock()`, `getMaxHCUPerTx()`,
 * `getMaxHCUDepthPerTx()`, `isBlockHCUWhitelisted(address)`, and `getVersion()`.
 */

const ACL_ABI = parseAbi(['function getFHEVMExecutorAddress() view returns (address)']);

const EXECUTOR_ABI = parseAbi(['function getHCULimitAddress() view returns (address)']);

const HCU_LIMIT_ABI = parseAbi([
  'function getVersion() pure returns (string)',
  'function getGlobalHCUCapPerBlock() view returns (uint48)',
  'function getMaxHCUPerTx() view returns (uint48)',
  'function getMaxHCUDepthPerTx() view returns (uint48)',
  'function isBlockHCUWhitelisted(address account) view returns (bool)',
]);

export interface HcuLimits {
  readonly acl: Address;
  readonly executor: Address;
  readonly hcuLimit: Address;
  /** The name and version `HCULimit.getVersion()` reports. */
  readonly version: string;
  /** HCU all callers outside the whitelist may use together in one block. */
  readonly perBlock: bigint;
  readonly perTransaction: bigint;
  readonly depthPerTransaction: bigint;
  /** Whether the game bypasses the block limit. */
  readonly gameWhitelisted: boolean;
}

/** Where the limits come from, for the report. */
export const HCU_LIMIT_SOURCE =
  "Read on chain: the ACL of the `@zama-fhe/sdk` chain preset, its `getFHEVMExecutorAddress()`, the executor's `getHCULimitAddress()`, then `getGlobalHCUCapPerBlock()`, `getMaxHCUPerTx()`, `getMaxHCUDepthPerTx()`, and `isBlockHCUWhitelisted(game)` of `HCULimit`, as `src/contracts/HCULimit.sol` of `@fhevm/host-contracts-cleartext` 0.13.1 declares them. Per block metering came with FHEVM v0.12 (docs.zama.org/protocol/changelog); the documentation publishes no value for it.";

/**
 * Reads the HCU limits of the chain.
 *
 * @param client A client of the chain.
 * @param acl The ACL contract of the chain, from the chain preset of the Zama SDK.
 * @param game The game, whose place on the whitelist is reported.
 */
export async function readHcuLimits(
  client: PublicClient,
  acl: Address,
  game: Address,
): Promise<HcuLimits> {
  const executor = await client.readContract({
    address: acl,
    abi: ACL_ABI,
    functionName: 'getFHEVMExecutorAddress',
  });
  const hcuLimit = await client.readContract({
    address: executor,
    abi: EXECUTOR_ABI,
    functionName: 'getHCULimitAddress',
  });
  const read = { address: hcuLimit, abi: HCU_LIMIT_ABI } as const;
  const [version, perBlock, perTransaction, depthPerTransaction, gameWhitelisted] =
    await Promise.all([
      client.readContract({ ...read, functionName: 'getVersion' }),
      client.readContract({ ...read, functionName: 'getGlobalHCUCapPerBlock' }),
      client.readContract({ ...read, functionName: 'getMaxHCUPerTx' }),
      client.readContract({ ...read, functionName: 'getMaxHCUDepthPerTx' }),
      client.readContract({ ...read, functionName: 'isBlockHCUWhitelisted', args: [game] }),
    ]);
  return {
    acl,
    executor,
    hcuLimit,
    version,
    perBlock: BigInt(perBlock),
    perTransaction: BigInt(perTransaction),
    depthPerTransaction: BigInt(depthPerTransaction),
    gameWhitelisted,
  };
}
