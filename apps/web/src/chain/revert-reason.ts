import { contractErrorName, type deepPullGameAbi } from '@deeppull/fhe-client';
import {
  decodeFunctionData,
  type Abi,
  type Address,
  type Chain,
  type PublicClient,
  type SimulateContractParameters,
  type TransactionReceipt,
} from 'viem';

/**
 * Why a gameplay transaction reverted after it was mined. The gas estimate catches most refusals
 * before anything is sent, but a move can still revert once mined: another move of the same
 * session key went first (a trip mined before a sale), or the estimate ran on a block that the
 * mined one no longer matches. The receipt says only "reverted", so the call is run again on the
 * state of its block, where the same rule refuses it again with its custom error. Contract
 * errors carry public facts only (CLAUDE.md section 7, rule 5).
 */

/** The game contract as the replay needs it. */
export interface ReplayContract {
  readonly address: Address;
  readonly abi: typeof deepPullGameAbi;
}

/** The chain reads the replay makes. */
export type ReplayClient = Pick<PublicClient, 'getTransaction' | 'simulateContract'>;

/**
 * The error a reverted transaction raises when it is run again on the state of its block: a
 * viem `ContractFunctionExecutionError` whose cause is the decoded `ContractFunctionRevertedError`
 * (what `describeFailure` reads). Undefined when the replay cannot tell: the transaction is not
 * a call of the game, it passes on that state, or a read failed.
 */
export async function replayRevert(
  client: ReplayClient,
  contract: ReplayContract,
  receipt: Pick<TransactionReceipt, 'transactionHash' | 'blockNumber'>,
): Promise<unknown> {
  try {
    const transaction = await client.getTransaction({ hash: receipt.transactionHash });
    const call = decodeFunctionData({ abi: contract.abi, data: transaction.input });
    // The game's call, as the session key or the wallet sent it, on the state of its block.
    const replay: SimulateContractParameters<
      Abi,
      string,
      readonly unknown[],
      Chain | undefined,
      Chain | undefined,
      Address
    > = {
      address: contract.address,
      abi: contract.abi,
      functionName: call.functionName,
      args: call.args,
      account: transaction.from,
      blockNumber: receipt.blockNumber,
    };
    await client.simulateContract(replay);
    return undefined;
  } catch (error) {
    return contractErrorName(error) === undefined ? undefined : error;
  }
}
