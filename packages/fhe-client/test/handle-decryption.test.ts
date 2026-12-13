import type { DecryptInput } from '@zama-fhe/sdk';
import type { Hex } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EMPTY_HANDLE } from '../src/clear-values.ts';
import {
  DECRYPT_BATCH_HANDLES,
  DECRYPT_CONCURRENCY,
  DecryptionFlights,
  DecryptionTimeoutError,
  decryptHandles,
  decryptionBatches,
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

/** Distinct handles 1 to `count`, as a record book of `count / 3` records would hold. */
function handlesUpTo(count: number): Hex[] {
  return Array.from(
    { length: count },
    (_, index): Hex => `0x${(index + 1).toString(16).padStart(64, '0')}`,
  );
}

/** The value the test relayer decrypts a handle to. */
function valueOf(handle: Hex): bigint {
  return BigInt(handle) * 10n;
}

/** The handles of one request the relayer received. */
function requested(inputs: readonly DecryptInput[]): Hex[] {
  return inputs.map((input) => input.encryptedValue);
}

describe('decryptionBatches', () => {
  it('splits 105 handles into requests of at most 48, each handle once', () => {
    const handles = handlesUpTo(105);
    const batches = decryptionBatches([...handles, ...handles.slice(0, 10)]);
    expect(batches.map((batch) => batch.length)).toEqual([48, 48, 9]);
    expect(batches.flat().sort()).toEqual([...handles].sort());
  });

  it('gives the same requests for the same set in any order', () => {
    const handles = handlesUpTo(105);
    expect(decryptionBatches([...handles].reverse())).toEqual(decryptionBatches(handles));
  });

  it('keeps 48 handles or fewer in one request', () => {
    expect(decryptionBatches(handlesUpTo(DECRYPT_BATCH_HANDLES))).toHaveLength(1);
    expect(decryptionBatches([])).toEqual([]);
  });
});

describe('decryptOwnValues in requests', () => {
  it('decrypts a large book in requests of at most 48, two at a time, in input order', async () => {
    let inFlight = 0;
    let mostInFlight = 0;
    const decrypt = vi.fn<DecryptValues>(async (inputs) => {
      inFlight += 1;
      mostInFlight = Math.max(mostInFlight, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return Object.fromEntries(requested(inputs).map((handle) => [handle, valueOf(handle)]));
    });
    const handles = handlesUpTo(105);
    // A record book in record order, with an empty handle and a repeated one in it.
    const asked = [
      ...handles.slice(0, 50),
      EMPTY_HANDLE,
      ...handles.slice(50),
      ...handles.slice(3, 4),
    ];

    const values = await decryptOwnValues(decrypt, GAME, asked);

    expect(values).toEqual(asked.map((handle) => (handle === EMPTY_HANDLE ? 0n : valueOf(handle))));
    const sent = decrypt.mock.calls.map(([inputs]) => requested(inputs));
    expect(sent).toHaveLength(3);
    for (const batch of sent) expect(batch.length).toBeLessThanOrEqual(DECRYPT_BATCH_HANDLES);
    // Every handle is decrypted exactly once, and the empty handle never.
    expect(sent.flat().sort()).toEqual([...handles].sort());
    expect(mostInFlight).toBe(DECRYPT_CONCURRENCY);
  });

  it('times out on a slow request with its own deadline and lets the others finish', async () => {
    vi.useFakeTimers();
    const relayer = queuedRelayer();
    const handles = handlesUpTo(105);
    const result = decryptOwnValues(relayer.decrypt, GAME, handles, { deadlineMs: 60_000 });
    const settled = expect(result).rejects.toBeInstanceOf(DecryptionTimeoutError);
    expect(relayer.decrypt).toHaveBeenCalledTimes(DECRYPT_CONCURRENCY);

    // The first request answers after 50 s, so the third leaves then.
    await vi.advanceTimersByTimeAsync(50_000);
    const answer = (index: number): void => {
      const inputs = relayer.decrypt.mock.calls[index]?.[0] ?? [];
      relayer.pending[index]?.resolve(
        Object.fromEntries(requested(inputs).map((handle) => [handle, valueOf(handle)])),
      );
    };
    answer(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(relayer.decrypt).toHaveBeenCalledTimes(3);

    // The second request reaches its deadline at 60 s; the third has its own until 110 s.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(relayer.pending[1]?.signal?.aborted).toBe(true);
    expect(relayer.pending[2]?.signal?.aborted).toBe(false);
    answer(2);
    await settled;
    expect(relayer.pending[0]?.signal?.aborted).toBe(false);
    expect(relayer.decrypt).toHaveBeenCalledTimes(3);
  });

  it('shares every request of a large book with a caller asking for the same set', async () => {
    const relayer = queuedRelayer();
    const flights = new DecryptionFlights();
    const handles = handlesUpTo(105);
    const first = decryptOwnValues(relayer.decrypt, GAME, handles, { flights });
    const second = decryptOwnValues(relayer.decrypt, GAME, [...handles].reverse(), { flights });
    expect(relayer.decrypt).toHaveBeenCalledTimes(DECRYPT_CONCURRENCY);
    expect(flights.size).toBe(DECRYPT_CONCURRENCY);

    for (let index = 0; index < 3; index += 1) {
      await vi.waitFor(() => {
        expect(relayer.pending[index]).toBeDefined();
      });
      const inputs = relayer.decrypt.mock.calls[index]?.[0] ?? [];
      relayer.pending[index]?.resolve(
        Object.fromEntries(requested(inputs).map((handle) => [handle, valueOf(handle)])),
      );
    }

    await expect(first).resolves.toEqual(handles.map(valueOf));
    await expect(second).resolves.toEqual([...handles].reverse().map(valueOf));
    expect(relayer.decrypt).toHaveBeenCalledTimes(3);
    expect(flights.size).toBe(0);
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
