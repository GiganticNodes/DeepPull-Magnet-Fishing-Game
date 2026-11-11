import { deepPullGameAbi } from '@deeppull/fhe-client';
import { parseEventLogs, type TransactionReceipt } from 'viem';

/**
 * What the events of a mined transaction say. Events carry public facts only: ids, places,
 * and the public success flag of a purchase.
 */

type ReceiptLogs = Pick<TransactionReceipt, 'logs'>;

/** A transaction that was expected to emit an event did not. */
export class MissingEventError extends Error {
  constructor(eventName: string) {
    super(`The transaction emitted no ${eventName} event.`);
    this.name = 'MissingEventError';
  }
}

/** The id of the cast record a `cast` transaction appended. */
export function castRecordId(receipt: ReceiptLogs): bigint {
  const [event] = parseEventLogs({ abi: deepPullGameAbi, eventName: 'Cast', logs: receipt.logs });
  if (event === undefined) throw new MissingEventError('Cast');
  return event.args.recordId;
}

/** The id of the scan a `scan` transaction stored. */
export function scanId(receipt: ReceiptLogs): bigint {
  const [event] = parseEventLogs({
    abi: deepPullGameAbi,
    eventName: 'Scanned',
    logs: receipt.logs,
  });
  if (event === undefined) throw new MissingEventError('Scanned');
  return event.args.scanId;
}

/** The id of the purchase a `requestPurchase` transaction opened. */
export function requestedPurchaseId(receipt: ReceiptLogs): bigint {
  const [event] = parseEventLogs({
    abi: deepPullGameAbi,
    eventName: 'PurchaseRequested',
    logs: receipt.logs,
  });
  if (event === undefined) throw new MissingEventError('PurchaseRequested');
  return event.args.purchaseId;
}
