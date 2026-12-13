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
 * How long the browser waits for one decryption, retries included, in milliseconds. The relayer
 * queues a request while the Zama network is busy, and the SDK waits up to an hour by default
 * (`RelayerRequestOptions.timeout`). A player waits a minute at most, then reads that the network
 * is slow and can try again (playtest 2026-12-13: requests stayed queued for over 10 minutes).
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

/** How a browser decryption is bounded and shared. Both are off for the Node entry. */
export interface DecryptControl {
  /** Deadline of the whole decryption, retries included, in milliseconds. */
  readonly deadlineMs?: number;
  /** Flights to share with other callers. */
  readonly flights?: DecryptionFlights;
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
 * Decrypts the non empty handles of one contract with the fresh handle retry, bounded by the
 * deadline and shared with callers asking for the same handles at the same time.
 */
export function decryptHandles(
  decryptValues: DecryptValues,
  contractAddress: Hex,
  encrypted: readonly Hex[],
  control: DecryptControl = {},
): Promise<Readonly<Record<Hex, unknown>>> {
  const inputs = [...new Set(encrypted)].map((encryptedValue) => ({
    encryptedValue,
    contractAddress,
  }));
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
    : control.flights.share(flightKey(contractAddress, encrypted), run);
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
