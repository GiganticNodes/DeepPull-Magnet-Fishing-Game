import { deepPullGameAbi } from '@deeppull/fhe-client';
import { encodeFunctionData, type Address, type Hash } from 'viem';
import { describe, expect, it } from 'vitest';

import { describeActivity } from '../screens/hud/activity-text.ts';
import { describeFailure } from './errors.ts';
import { replayRevert, type ReplayClient } from './revert-reason.ts';

const GAME: Address = '0x00000000000000000000000000000000000000aa';
const PLAYER: Address = '0x00000000000000000000000000000000000000bb';
const HASH: Hash = `0x${'11'.repeat(32)}`;
const RECEIPT = { transactionHash: HASH, blockNumber: 42n };

/** An error shaped like viem's: the decoded custom error sits in the cause chain. */
function revert(errorName: string): Error {
  const reverted = Object.assign(new Error(`${errorName} happened`), {
    name: 'ContractFunctionRevertedError',
    data: { errorName, args: [] },
  });
  return Object.assign(new Error('The contract function reverted.'), {
    name: 'ContractFunctionExecutionError',
    cause: reverted,
  });
}

interface Seen {
  args?: unknown;
  functionName?: unknown;
  blockNumber?: unknown;
  account?: unknown;
}

function client(simulate: () => Promise<unknown>, seen: Seen = {}): ReplayClient {
  const fake = {
    getTransaction: () =>
      Promise.resolve({
        from: PLAYER,
        input: encodeFunctionData({ abi: deepPullGameAbi, functionName: 'sellCargo', args: [1] }),
      }),
    simulateContract: (parameters: Seen) => {
      Object.assign(seen, parameters);
      return simulate();
    },
  };
  return fake as unknown as ReplayClient;
}

describe('replayRevert', () => {
  it('reads the custom error of a mined revert by running the call on its block', async () => {
    const seen: Seen = {};
    const error = await replayRevert(
      client(() => Promise.reject(revert('NotInTown')), seen),
      { address: GAME, abi: deepPullGameAbi },
      RECEIPT,
    );
    expect(seen).toMatchObject({
      functionName: 'sellCargo',
      args: [1],
      blockNumber: 42n,
      account: PLAYER,
    });
    const failure = describeFailure(error);
    expect(failure.code).toBe('NotInTown');
    // The chip says why in a few words instead of "did not go through".
    expect(describeActivity('sell', 'failed', failure.message)).toBe(
      'Selling: you have to be in Town for this',
    );
  });

  it('gives nothing when the replay cannot tell', async () => {
    const contract = { address: GAME, abi: deepPullGameAbi };
    // It passes on that state (the revert came from something else).
    expect(
      await replayRevert(
        client(() => Promise.resolve({})),
        contract,
        RECEIPT,
      ),
    ).toBeUndefined();
    // A read failed, not a rule.
    expect(
      await replayRevert(
        client(() => Promise.reject(new Error('fetch failed'))),
        contract,
        RECEIPT,
      ),
    ).toBeUndefined();
    const broken = {
      getTransaction: () => Promise.reject(new Error('not found')),
      simulateContract: () => Promise.resolve({}),
    } as unknown as ReplayClient;
    expect(await replayRevert(broken, contract, RECEIPT)).toBeUndefined();
  });
});

describe('the reason of a failed move in the chip', () => {
  it('names the rule that refused a cast or a sale', () => {
    expect(describeActivity('sell', 'failed', describeFailure(revert('NotArrived')).message)).toBe(
      'Selling: you are still on the road',
    );
    expect(describeActivity('sell', 'failed')).toMatch(/^Selling: /);
  });
});
