import type { Hash } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import { describeFailure } from './errors.ts';
import {
  SESSION_RECEIPT_WAIT,
  TransactionStalledError,
  speedUpFees,
  waitForReceipt,
  type Fees,
  type MinedReceipt,
  type ReceiptSource,
  type SentTransaction,
} from './receipt-wait.ts';

const FIRST: Hash = `0x${'1'.repeat(64)}`;
const FASTER: Hash = `0x${'2'.repeat(64)}`;
const FASTEST: Hash = `0x${'3'.repeat(64)}`;

interface Receipt extends MinedReceipt {
  readonly transactionHash: Hash;
}

/** A network on a fake clock that mines `hash` at `minedAtMs`, or never. */
function network(mined: { hash: Hash; atMs: number } | undefined, fees: Fees) {
  let clock = 0;
  const source: ReceiptSource<Receipt> = {
    receipt: vi.fn((hash: Hash) =>
      Promise.resolve(
        mined?.hash === hash && clock >= mined.atMs
          ? { status: 'success' as const, transactionHash: hash }
          : undefined,
      ),
    ),
    currentFees: vi.fn(() => Promise.resolve(fees)),
    now: () => clock,
    sleep: vi.fn((ms: number) => {
      clock += ms;
      return Promise.resolve();
    }),
  };
  return { source, elapsed: () => clock };
}

const LOW: Fees = { maxFeePerGas: 12n, maxPriorityFeePerGas: 3n };

function sentWith(...hashes: Hash[]) {
  const queue = [...hashes];
  const resend = vi.fn<(fees: Fees) => Promise<Hash>>(() => {
    const next = queue.shift();
    return next === undefined ? Promise.reject(new Error('nonce too low')) : Promise.resolve(next);
  });
  const sent: SentTransaction = { fees: LOW, resend };
  return { sent, resend };
}

describe('speedUpFees', () => {
  it('at least doubles both fees, which a replacement needs', () => {
    expect(speedUpFees(LOW, LOW)).toEqual({ maxFeePerGas: 24n, maxPriorityFeePerGas: 6n });
  });

  it('follows the network when it asks for more than twice the last fees', () => {
    const busy: Fees = { maxFeePerGas: 1_000n, maxPriorityFeePerGas: 100n };
    expect(speedUpFees(LOW, busy)).toEqual({ maxFeePerGas: 1_100n, maxPriorityFeePerGas: 100n });
  });

  it('never offers a zero tip', () => {
    const free: Fees = { maxFeePerGas: 0n, maxPriorityFeePerGas: 0n };
    expect(speedUpFees(free, free).maxPriorityFeePerGas).toBe(1n);
  });
});

describe('waitForReceipt', () => {
  it('returns the receipt of a quick transaction without a speed up', async () => {
    const { source } = network({ hash: FIRST, atMs: 6_000 }, LOW);
    const { sent, resend } = sentWith(FASTER);
    const receipt = await waitForReceipt(source, FIRST, sent, SESSION_RECEIPT_WAIT);
    expect(receipt.transactionHash).toBe(FIRST);
    expect(resend).not.toHaveBeenCalled();
  });

  it('sends the move again with higher fees once it waits too long, and takes that receipt', async () => {
    const { source, elapsed } = network({ hash: FASTER, atMs: 40_000 }, LOW);
    const { sent, resend } = sentWith(FASTER);
    const receipt = await waitForReceipt(source, FIRST, sent, SESSION_RECEIPT_WAIT);
    expect(receipt.transactionHash).toBe(FASTER);
    expect(resend).toHaveBeenCalledTimes(1);
    expect(resend).toHaveBeenCalledWith({ maxFeePerGas: 24n, maxPriorityFeePerGas: 6n });
    expect(elapsed()).toBeLessThan(45_000);
  });

  it('still takes the receipt of the first try when it is mined after a speed up', async () => {
    const { source } = network({ hash: FIRST, atMs: 50_000 }, LOW);
    const { sent } = sentWith(FASTER);
    const receipt = await waitForReceipt(source, FIRST, sent, SESSION_RECEIPT_WAIT);
    expect(receipt.transactionHash).toBe(FIRST);
  });

  it('speeds up twice at most, then gives up with a stalled error', async () => {
    const { source, elapsed } = network(undefined, LOW);
    const { sent, resend } = sentWith(FASTER, FASTEST);
    await expect(waitForReceipt(source, FIRST, sent, SESSION_RECEIPT_WAIT)).rejects.toBeInstanceOf(
      TransactionStalledError,
    );
    expect(resend).toHaveBeenCalledTimes(2);
    expect(resend.mock.calls[1]?.[0]).toEqual({ maxFeePerGas: 48n, maxPriorityFeePerGas: 12n });
    expect(elapsed()).toBe(SESSION_RECEIPT_WAIT.giveUpAtMs);
  });

  it('keeps waiting when a speed up cannot be sent', async () => {
    const { source } = network({ hash: FIRST, atMs: 60_000 }, LOW);
    const { sent, resend } = sentWith();
    const receipt = await waitForReceipt(source, FIRST, sent, SESSION_RECEIPT_WAIT);
    expect(receipt.transactionHash).toBe(FIRST);
    expect(resend).toHaveBeenCalledTimes(1);
  });

  it('only waits for a transaction it cannot send again', async () => {
    const { source, elapsed } = network(undefined, LOW);
    await expect(waitForReceipt(source, FIRST, undefined, SESSION_RECEIPT_WAIT)).rejects.toThrow(
      TransactionStalledError,
    );
    expect(source.currentFees).not.toHaveBeenCalled();
    expect(elapsed()).toBe(SESSION_RECEIPT_WAIT.giveUpAtMs);
  });

  it('keeps looking while the endpoint fails for a moment', async () => {
    const { source } = network({ hash: FIRST, atMs: 9_000 }, LOW);
    const answer = source.receipt;
    let calls = 0;
    const flaky: ReceiptSource<Receipt> = {
      ...source,
      receipt: (hash) => {
        calls += 1;
        return calls === 1 ? Promise.reject(new Error('502')) : answer(hash);
      },
    };
    const receipt = await waitForReceipt(flaky, FIRST, undefined, SESSION_RECEIPT_WAIT);
    expect(receipt.transactionHash).toBe(FIRST);
  });
});

describe('describeFailure of a stalled move', () => {
  it('tells the player to try again instead of saying nothing changed', () => {
    const failure = describeFailure(new TransactionStalledError(FIRST));
    expect(failure.code).toBe('Stalled');
    expect(failure.hint).toBe('It may still go through. Try again in a moment.');
  });

  it('words a decryption that timed out as a slow Zama network', () => {
    const timeout = Object.assign(new Error('The decryption did not finish in time.'), {
      name: 'DecryptionTimeoutError',
    });
    expect(describeFailure(timeout)).toMatchObject({
      code: 'ZamaSlow',
      message: 'The Zama network is slow right now.',
    });
  });
});
