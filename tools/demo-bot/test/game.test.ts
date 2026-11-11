import { TRANSACTION_GAS_CAP, deepPullGameAbi, gasLimitFor } from '@deeppull/fhe-client/node';
import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  type Hex,
  type Log,
} from 'viem';
import { describe, expect, it } from 'vitest';

import { castRecordId, purchaseSuccess, revertOf } from '../src/game.ts';

const PLAYER = '0x1234567890abcdef1234567890abcdef12345678';
const GAME = '0x00000000000000000000000000000000000000aa';

/** A mined log of the game. `encodeEventTopics` leaves null for arguments it was not given. */
function log(topics: readonly (Hex | Hex[] | null)[], data: Hex): Log<bigint, number, false> {
  const [signature, ...rest] = topics.filter((topic): topic is Hex => typeof topic === 'string');
  if (signature === undefined) throw new Error('A log needs the event signature.');
  return {
    address: GAME,
    topics: [signature, ...rest],
    data,
    blockHash: `0x${'11'.repeat(32)}`,
    blockNumber: 7n,
    logIndex: 0,
    transactionHash: `0x${'22'.repeat(32)}`,
    transactionIndex: 0,
    removed: false,
  };
}

describe('the shared gas limit', () => {
  it('adds a quarter and stays under the per transaction cap', () => {
    expect(gasLimitFor(8_000_000n)).toBe(10_000_000n);
    expect(gasLimitFor(15_000_000n)).toBe(TRANSACTION_GAS_CAP);
  });
});

describe('revertOf', () => {
  it('names the custom error of a refused call and its public arguments', () => {
    const data = encodeErrorResult({
      abi: deepPullGameAbi,
      errorName: 'CellCoolingDown',
      args: [1_800_000_900n],
    });
    const reverted = new ContractFunctionRevertedError({
      abi: deepPullGameAbi,
      data,
      functionName: 'cast',
    });
    const error = new ContractFunctionExecutionError(reverted, {
      abi: deepPullGameAbi,
      functionName: 'cast',
      args: [13, 1],
    });
    expect(revertOf(error)).toEqual({ name: 'CellCoolingDown', args: [1_800_000_900n] });
  });

  it('knows nothing of other failures', () => {
    expect(revertOf(new Error('network down'))).toBeUndefined();
    expect(revertOf('nothing')).toBeUndefined();
  });
});

describe('receipt events', () => {
  it('reads the record id of a cast', () => {
    const topics = encodeEventTopics({
      abi: deepPullGameAbi,
      eventName: 'Cast',
      args: { player: PLAYER },
    });
    const data = encodeAbiParameters(
      [{ type: 'uint8' }, { type: 'uint16' }, { type: 'uint8' }, { type: 'uint256' }],
      [1, 37, 1, 12n],
    );
    expect(castRecordId({ logs: [log(topics, data)] })).toBe(12n);
    expect(() => castRecordId({ logs: [] })).toThrow('The cast emitted no Cast event.');
  });

  it('reads the public success flag of a purchase', () => {
    const traveled = log(
      encodeEventTopics({ abi: deepPullGameAbi, eventName: 'Traveled', args: { player: PLAYER } }),
      encodeAbiParameters(
        [{ type: 'uint8' }, { type: 'uint8' }, { type: 'uint8' }, { type: 'uint64' }],
        [0, 2, 2, 1_800_000_067n],
      ),
    );
    const finalized = log(
      encodeEventTopics({
        abi: deepPullGameAbi,
        eventName: 'PurchaseFinalized',
        args: { player: PLAYER },
      }),
      encodeAbiParameters([{ type: 'uint256' }, { type: 'bool' }], [3n, true]),
    );
    expect(purchaseSuccess({ logs: [finalized] })).toBe(true);
    expect(purchaseSuccess({ logs: [traveled] })).toBeUndefined();
  });
});
