import { deepPullGameAbi } from '@deeppull/fhe-client';
import { encodeAbiParameters, encodeEventTopics, type TransactionReceipt } from 'viem';
import { describe, expect, it } from 'vitest';

import { MissingEventError, castRecordId, requestedPurchaseId } from './events.ts';

const GAME = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const PLAYER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

type MinedLog = TransactionReceipt['logs'][number];

/** A mined log of the game with the given topics and data. */
function log(topics: readonly unknown[], data: `0x${string}`): MinedLog {
  return {
    address: GAME,
    blockHash: `0x${'11'.repeat(32)}`,
    blockNumber: 12n,
    data,
    logIndex: 0,
    transactionHash: `0x${'22'.repeat(32)}`,
    transactionIndex: 0,
    removed: false,
    topics: topics as MinedLog['topics'],
  };
}

function castLog(recordId: bigint): MinedLog {
  const topics = encodeEventTopics({
    abi: deepPullGameAbi,
    eventName: 'Cast',
    args: { player: PLAYER },
  });
  const data = encodeAbiParameters(
    [{ type: 'uint8' }, { type: 'uint16' }, { type: 'uint8' }, { type: 'uint256' }],
    [1, 17, 1, recordId],
  );
  return log(topics, data);
}

function purchaseRequestedLog(purchaseId: bigint): MinedLog {
  const topics = encodeEventTopics({
    abi: deepPullGameAbi,
    eventName: 'PurchaseRequested',
    args: { player: PLAYER },
  });
  const data = encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'uint16' }, { type: 'uint16' }],
    [purchaseId, 261, 1],
  );
  return log(topics, data);
}

describe('castRecordId', () => {
  it('reads the record id of the Cast event', () => {
    expect(castRecordId({ logs: [castLog(41n)] })).toBe(41n);
  });

  it('finds the event among the logs of other contracts and events', () => {
    const foreign = log([`0x${'ab'.repeat(32)}`], '0x');
    expect(castRecordId({ logs: [foreign, purchaseRequestedLog(3n), castLog(7n)] })).toBe(7n);
  });

  it('fails when the transaction was not a cast', () => {
    expect(() => castRecordId({ logs: [purchaseRequestedLog(3n)] })).toThrow(MissingEventError);
    expect(() => castRecordId({ logs: [] })).toThrow('The transaction emitted no Cast event.');
  });
});

describe('requestedPurchaseId', () => {
  it('reads the purchase id of the PurchaseRequested event', () => {
    expect(requestedPurchaseId({ logs: [purchaseRequestedLog(5n)] })).toBe(5n);
  });

  it('fails when the transaction opened no purchase', () => {
    expect(() => requestedPurchaseId({ logs: [castLog(1n)] })).toThrow(MissingEventError);
  });
});
