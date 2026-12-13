import type { Hex } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DecryptionFlights,
  DecryptionTimeoutError,
  decryptHandles,
  decryptOwnValues,
  flightKey,
  isDecryptionTimeout,
  provePublicHandles,
  type DecryptValues,
} from '../src/handle-decryption.ts';

const GAME: Hex = '0x00000000000000000000000000000000000000aa';
const A: Hex = `0x${'1'.repeat(64)}`;
const B: Hex = `0x${'2'.repeat(64)}`;

/** A relayer that keeps a request queued until the test answers it. */
function queuedRelayer() {
  const pending: { resolve: (values: Record<Hex, unknown>) => void; signal?: AbortSignal }[] = [];
  const decrypt = vi.fn<DecryptValues>(
    (_inputs, options) =>
      new Promise((resolve) => {
        pending.push({
          resolve,
          ...(options?.signal === undefined ? {} : { signal: options.signal }),
        });
      }),
  );
  return { decrypt, pending };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('flightKey', () => {
  it('names the same set of handles the same way, in any order and letter case', () => {
    expect(flightKey(GAME, [A, B])).toBe(flightKey(GAME, [B, A, A]));
    expect(flightKey(GAME, [A])).toBe(flightKey(GAME.toUpperCase() as Hex, [A]));
    expect(flightKey(GAME, [A])).not.toBe(flightKey(GAME, [B]));
  });
});

describe('decryptHandles', () => {
  it('asks the relayer once for the same handles while a request is on its way', async () => {
    const relayer = queuedRelayer();
    const flights = new DecryptionFlights();
    const first = decryptHandles(relayer.decrypt, GAME, [A, B], { flights });
    const second = decryptHandles(relayer.decrypt, GAME, [B, A], { flights });
    expect(relayer.decrypt).toHaveBeenCalledTimes(1);
    expect(flights.size).toBe(1);

    relayer.pending[0]?.resolve({ [A]: 1n, [B]: 2n });
    await expect(first).resolves.toEqual({ [A]: 1n, [B]: 2n });
    await expect(second).resolves.toEqual({ [A]: 1n, [B]: 2n });
    expect(flights.size).toBe(0);

    // Once answered, a new request is a new flight.
    void decryptHandles(relayer.decrypt, GAME, [A, B], { flights });
    expect(relayer.decrypt).toHaveBeenCalledTimes(2);
  });

  it('gives up at the deadline, aborts the request, and sends no further one', async () => {
    vi.useFakeTimers();
    const relayer = queuedRelayer();
    const result = decryptHandles(relayer.decrypt, GAME, [A], { deadlineMs: 60_000 });
    const settled = expect(result).rejects.toBeInstanceOf(DecryptionTimeoutError);

    await vi.advanceTimersByTimeAsync(59_999);
    expect(relayer.pending[0]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await settled;
    expect(relayer.pending[0]?.signal?.aborted).toBe(true);

    await vi.advanceTimersByTimeAsync(120_000);
    expect(relayer.decrypt).toHaveBeenCalledTimes(1);
  });

  it('frees the flight after a timeout, so a retry asks the relayer again', async () => {
    vi.useFakeTimers();
    const relayer = queuedRelayer();
    const flights = new DecryptionFlights();
    const first = decryptHandles(relayer.decrypt, GAME, [A], { deadlineMs: 1_000, flights });
    const settled = expect(first).rejects.toSatisfy(isDecryptionTimeout);
    await vi.advanceTimersByTimeAsync(1_000);
    await settled;
    expect(flights.size).toBe(0);

    const retry = decryptHandles(relayer.decrypt, GAME, [A], { deadlineMs: 1_000, flights });
    expect(relayer.decrypt).toHaveBeenCalledTimes(2);
    relayer.pending[1]?.resolve({ [A]: 7n });
    await expect(retry).resolves.toEqual({ [A]: 7n });
  });

  it('still retries a fresh handle the relayer refuses for a moment', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const decrypt = vi.fn<DecryptValues>(() => {
      calls += 1;
      return calls < 3
        ? Promise.reject(new Error('not computed yet'))
        : Promise.resolve({ [A]: 5n });
    });
    const result = decryptOwnValues(decrypt, GAME, [A], { deadlineMs: 60_000 });
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(result).resolves.toEqual([5n]);
    expect(decrypt).toHaveBeenCalledTimes(3);
  });
});

describe('provePublicHandles', () => {
  it('gives up at the deadline when the relayer keeps the request queued', async () => {
    vi.useFakeTimers();
    const decryptPublic = vi.fn(() => new Promise<never>(() => undefined));
    const result = provePublicHandles(decryptPublic, [A], 45_000);
    const settled = expect(result).rejects.toBeInstanceOf(DecryptionTimeoutError);
    await vi.advanceTimersByTimeAsync(45_000);
    await settled;
    expect(decryptPublic).toHaveBeenCalledTimes(1);
  });
});
