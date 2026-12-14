import type { DecryptInput, DecryptPublicValuesResult, RelayerRequestOptions } from '@zama-fhe/sdk';
import type { Hex } from 'viem';

import { clearInteger, isEmptyHandle } from './clear-values.ts';
import { FRESH_HANDLE_RETRY, isWorthRetrying, retrying, type RetryPolicy } from './retry.ts';

/**
 * The decryption steps that the browser hooks and the Node entry share. They receive the decrypt
 * calls of the Zama SDK as functions, so this module loads neither React nor a relayer.
 */

/** Publicly decryptable values with the proof a contract verifies. */
export interface PublicValuesProof {
  /** The clear values in the order of the handles; a flag reads as 1n or 0n. */
  readonly values: readonly bigint[];
  /** The clear values, ABI encoded in the order of the handles, as `FHE.checkSignatures` expects. */
  readonly abiEncodedCleartexts: Hex;
  /** The KMS signatures for those clear values. */
  readonly decryptionProof: Hex;
}

/** Decryption on demand, for values a transaction has just produced. */
export interface HandleDecryption {
  /**
   * Decrypts integers the wallet may read, in the order of the handles. An empty handle is zero
   * and needs no decryption. It asks again while the coprocessors are still computing a fresh
   * handle.
   */
  readonly decryptOwn: (handles: readonly Hex[]) => Promise<bigint[]>;
  /**
   * Decrypts several publicly decryptable values with one KMS proof. Pass the handles in the
   * order the contract lists them for `FHE.checkSignatures`.
   */
  readonly provePublicValues: (handles: readonly Hex[]) => Promise<PublicValuesProof>;
}

/** The user decryption of the Zama SDK, `sdk.decryption.decryptValues`. */
export type DecryptValues = (
  inputs: DecryptInput[],
  options?: RelayerRequestOptions,
) => Promise<Readonly<Record<Hex, unknown>>>;

/**
 * How long the browser waits for one decryption request (`DECRYPT_BATCH_HANDLES` handles at
 * most), retries included, in milliseconds. The relayer queues a request while the Zama network
 * is busy, and the SDK waits up to an hour by default (`RelayerRequestOptions.timeout`). A player
 * waits a minute per request at most, then reads that the network is slow and can try again
 * (playtest 2026-12-13: requests stayed queued for over 10 minutes).
 */
export const DECRYPT_DEADLINE_MS = 60_000;

/** A decryption did not finish by its deadline: the Zama network is slow or busy. */
export class DecryptionTimeoutError extends Error {
  constructor() {
    super('The decryption did not finish in time.');
    this.name = 'DecryptionTimeoutError';
  }
}

/** True for the error of a decryption that ran out of time. */
export function isDecryptionTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === 'DecryptionTimeoutError';
}

/**
 * Runs `run` with a signal that aborts at the deadline. The result is a `DecryptionTimeoutError`
 * at the deadline even when `run` ignores the signal, so no caller waits longer.
 */
export function withDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>,
  deadlineMs: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DecryptionTimeoutError());
    }, deadlineMs);
  });
  return Promise.race([run(controller.signal), expired]).finally(() => {
    clearTimeout(timer);
  });
}

/**
 * Decryptions on their way, by key. A second request for the same handles while the first is
 * on its way gets the first one's result: the relayer is asked once (playtest 2026-12-13).
 */
export class DecryptionFlights {
  readonly #flights = new Map<string, Promise<Readonly<Record<Hex, unknown>>>>();

  /** The flight for `key`: the one on its way, or a new one that `run` starts. */
  share(
    key: string,
    run: () => Promise<Readonly<Record<Hex, unknown>>>,
  ): Promise<Readonly<Record<Hex, unknown>>> {
    const current = this.#flights.get(key);
    if (current !== undefined) return current;
    const flight = run().finally(() => {
      this.#flights.delete(key);
    });
    this.#flights.set(key, flight);
    return flight;
  }

  /** How many flights are on their way (for tests). */
  get size(): number {
    return this.#flights.size;
  }
}

/** The key of a decryption: the contract and the set of handles, in any order. */
export function flightKey(contractAddress: Hex, handles: readonly Hex[]): string {
  const set = [...new Set(handles.map((handle) => handle.toLowerCase()))].sort();
  return `${contractAddress.toLowerCase()}:${set.join(',')}`;
}

/**
 * Handles in one user decryption request at most. On Sepolia with `@zama-fhe/sdk` 3.7.1
 * (measured 2026-12-14, one wallet, cast records of 3 handles each), requests of up to 69
 * handles returned in 4 to 16 seconds, while every request of 72 handles or more (24 to 35
 * records) never returned, without an error, for 90 to 300 seconds. The SDK splits a request
 * only past 2048 cleartext bits, which 72 handles stay below. 48 keeps well clear of that limit.
 */
export const DECRYPT_BATCH_HANDLES = 48;

/** User decryption requests of one call on their way at the same time, at most. */
export const DECRYPT_CONCURRENCY = 2;

/**
 * The requests a set of handles is sent in: each handle once, at most `size` per request. The
 * handles are sorted first, so the same set in any order gives the same requests and shares
 * their flights.
 */
export function decryptionBatches(
  handles: readonly Hex[],
  size: number = DECRYPT_BATCH_HANDLES,
): Hex[][] {
  const unique = [...new Set(handles)].sort((a, b) => {
    const left = a.toLowerCase();
    const right = b.toLowerCase();
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const batches: Hex[][] = [];
  for (let start = 0; start < unique.length; start += size) {
    batches.push(unique.slice(start, start + size));
  }
  return batches;
}

/**
 * Runs `run` for every item, at most `limit` at the same time, and waits until every run has
 * settled. The results are in the order of the items.
 */
async function settleAll<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const settled: PromiseSettledResult<R>[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      try {
        // The index is below the length, so the item exists.
        settled[index] = { status: 'fulfilled', value: await run(items[index] as T) };
      } catch (reason) {
        settled[index] = { status: 'rejected', reason };
      }
    }
  };
  // Each worker sends its first request before the first await, so the requests leave at once.
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return settled;
}

/**
 * Clear values of handles the wallet already decrypted, kept by the caller (the sealed cache of
 * docs/adr/0024-hybrid-supabase.md). A handle names one ciphertext, so its value never changes:
 * a cached value can never be stale. The cache belongs to one wallet, chain, and contract; only
 * values the user decryption returned for that wallet are written to it.
 */
export interface HandleCache {
  /** The cached values among `handles`, by handle as given. Missing handles are left out. */
  readonly read: (handles: readonly Hex[]) => ReadonlyMap<Hex, bigint>;
  /** Keeps values the relayer has just decrypted. */
  readonly write: (values: ReadonlyMap<Hex, bigint>) => void;
}

/** How a browser decryption is bounded, shared, and cached. All are off for the Node entry. */
export interface DecryptControl {
  /** Deadline of each request, retries included, in milliseconds. */
  readonly deadlineMs?: number;
  /** Flights to share with other callers. */
  readonly flights?: DecryptionFlights;
  /** Values already known: only the other handles go to the relayer. */
  readonly cache?: HandleCache | undefined;
}

/** The cached values of `handles`, empty without a cache or when the cache fails. */
function cachedValues(
  cache: HandleCache | undefined,
  handles: readonly Hex[],
): ReadonlyMap<Hex, bigint> {
  if (cache === undefined) return new Map();
  try {
    return cache.read(handles);
  } catch {
    // The cache only saves requests: a broken one is skipped.
    return new Map();
  }
}

/** Files the integers of a decryption in the cache. Values that are not integers are skipped. */
function fileValues(
  cache: HandleCache | undefined,
  handles: readonly Hex[],
  values: Readonly<Record<Hex, unknown>>,
): void {
  if (cache === undefined) return;
  const clear = new Map<Hex, bigint>();
  for (const handle of handles) {
    if (!(handle in values)) continue;
    try {
      clear.set(handle, clearInteger(values[handle]));
    } catch {
      // Not an integer: left for the caller to report, never cached.
    }
  }
  if (clear.size === 0) return;
  try {
    cache.write(clear);
  } catch {
    // The cache only saves requests: a broken one is skipped.
  }
}

/**
 * The fresh handle retry for a decryption that may be aborted: once the deadline aborted it,
 * no further request is sent.
 */
function abortableRetry(signal: AbortSignal | undefined): RetryPolicy {
  if (signal === undefined) return FRESH_HANDLE_RETRY;
  return {
    ...FRESH_HANDLE_RETRY,
    retryable: (error) => !signal.aborted && isWorthRetrying(error),
  };
}

/**
 * Sends one request with the fresh handle retry, bounded by the deadline and shared with
 * callers asking for the same handles at the same time.
 */
function decryptBatch(
  decryptValues: DecryptValues,
  contractAddress: Hex,
  batch: readonly Hex[],
  control: DecryptControl,
): Promise<Readonly<Record<Hex, unknown>>> {
  const inputs = batch.map((encryptedValue) => ({ encryptedValue, contractAddress }));
  const attempt = (signal: AbortSignal | undefined) =>
    retrying(() => {
      if (signal?.aborted === true) return Promise.reject(new DecryptionTimeoutError());
      return decryptValues(inputs, signal === undefined ? undefined : { signal });
    }, abortableRetry(signal));
  const run = () =>
    control.deadlineMs === undefined
      ? attempt(undefined)
      : withDeadline((signal) => attempt(signal), control.deadlineMs);
  return control.flights === undefined
    ? run()
    : control.flights.share(flightKey(contractAddress, batch), run);
}

/**
 * Decrypts the non empty handles of one contract in requests of at most
 * `DECRYPT_BATCH_HANDLES` handles, `DECRYPT_CONCURRENCY` at a time. Each request has the fresh
 * handle retry and its own deadline, and is shared with callers asking for the same request at
 * the same time. A request that fails or times out does not stop the others: the call waits for
 * all of them, then throws the first error in request order. The values of the requests that
 * finished stay in the decrypt cache of the SDK, so the next try asks only for the rest.
 *
 * With `control.cache`, handles the cache knows are answered from it and never sent; the values
 * the relayer returns are written to it, also when another request failed.
 */
export async function decryptHandles(
  decryptValues: DecryptValues,
  contractAddress: Hex,
  encrypted: readonly Hex[],
  control: DecryptControl = {},
): Promise<Readonly<Record<Hex, unknown>>> {
  const cached = cachedValues(control.cache, encrypted);
  const missing = encrypted.filter((handle) => !cached.has(handle));
  const settled = await settleAll(decryptionBatches(missing), DECRYPT_CONCURRENCY, (batch) =>
    decryptBatch(decryptValues, contractAddress, batch, control),
  );
  const values: Record<Hex, unknown> = Object.fromEntries(cached);
  let failure: { readonly reason: unknown } | undefined;
  for (const result of settled) {
    if (result.status === 'rejected') {
      failure ??= { reason: result.reason };
      continue;
    }
    Object.assign(values, result.value);
  }
  // The requests that finished are kept even when another failed: the next try asks for less.
  fileValues(control.cache, missing, values);
  if (failure !== undefined) throw failure.reason;
  return values;
}

/** The public decryption of the Zama SDK, which returns the KMS proof with the values. */
export type DecryptPublicValues = (handles: Hex[]) => Promise<DecryptPublicValuesResult>;

/**
 * Decrypts integers of one contract that the signer of the permit may read.
 *
 * @param decryptValues The user decryption of the SDK.
 * @param contractAddress The contract the handles belong to.
 * @param handles The handles, in the order the values are returned.
 */
export async function decryptOwnValues(
  decryptValues: DecryptValues,
  contractAddress: Hex,
  handles: readonly Hex[],
  control: DecryptControl = {},
): Promise<bigint[]> {
  const encrypted = handles.filter((handle) => !isEmptyHandle(handle));
  const values: Readonly<Record<Hex, unknown>> =
    encrypted.length === 0
      ? {}
      : await decryptHandles(decryptValues, contractAddress, encrypted, control);
  return handles.map((handle) => (isEmptyHandle(handle) ? 0n : clearInteger(values[handle])));
}

/**
 * Decrypts publicly decryptable values with the KMS proof a contract verifies.
 *
 * @param decryptPublicValues The public decryption of the SDK.
 * @param handles The handles, in the order the contract lists them for `FHE.checkSignatures`.
 */
export async function provePublicHandles(
  decryptPublicValues: DecryptPublicValues,
  handles: readonly Hex[],
  deadlineMs?: number,
): Promise<PublicValuesProof> {
  // The public decryption of the SDK hook takes no signal: the deadline only stops the retries.
  const attempt = (signal: AbortSignal | undefined) =>
    retrying(() => decryptPublicValues([...handles]), abortableRetry(signal));
  const result =
    deadlineMs === undefined
      ? await attempt(undefined)
      : await withDeadline((signal) => attempt(signal), deadlineMs);
  return {
    values: handles.map((handle) => clearInteger(result.clearValues[handle])),
    abiEncodedCleartexts: result.abiEncodedClearValues,
    decryptionProof: result.decryptionProof,
  };
}
