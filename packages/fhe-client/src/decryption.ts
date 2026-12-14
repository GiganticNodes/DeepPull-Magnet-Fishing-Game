import { useQuery } from '@tanstack/react-query';
import { useDecryptPublicValues, useZamaSDK } from '@zama-fhe/react-sdk';
import type { ZamaSDK } from '@zama-fhe/sdk';
import { createContext, use, useCallback, useMemo, useSyncExternalStore } from 'react';
import type { Hex } from 'viem';

import { clearBoolean, clearInteger, isEmptyHandle } from './clear-values.ts';
import {
  DECRYPT_DEADLINE_MS,
  DecryptionFlights,
  decryptHandles,
  decryptOwnValues,
  flightKey,
  isDecryptionTimeout,
  provePublicHandles,
  type DecryptValues,
  type HandleCache,
  type HandleDecryption,
} from './handle-decryption.ts';

/**
 * Decryption for the game client. Everything here runs for the connected wallet: the session
 * key never decrypts. User decryption needs a permit, so these hooks belong below a permit
 * gate (`useHasPermit` and `useGrantPermit` of the Zama SDK); otherwise the SDK would ask the
 * wallet for a signature the player did not request.
 */

/** Values only the connected wallet may read. */
export interface SecretValues {
  /**
   * One integer per handle, in the order of the handles. Undefined while a handle is still
   * being read from the chain or decrypted.
   */
  readonly values: readonly bigint[] | undefined;
  readonly isError: boolean;
  /** True when the decryption failed because the Zama network did not answer in time. */
  readonly isSlow: boolean;
  /** Asks the relayer again now, instead of at the next automatic try. */
  readonly retry: () => void;
}

/** After a failed decryption, the next automatic try, in milliseconds. */
export const SECRET_RETRY_MS = 30_000;

/** Decryptions on their way, one set per SDK: requests for the same handles share one flight. */
const flightsBySdk = new WeakMap<ZamaSDK, DecryptionFlights>();

function flightsOf(sdk: ZamaSDK): DecryptionFlights {
  let flights = flightsBySdk.get(sdk);
  if (flights === undefined) {
    flights = new DecryptionFlights();
    flightsBySdk.set(sdk, flights);
  }
  return flights;
}

/** The user decryption of the SDK, with the per call options it accepts (signal, timeout). */
function userDecrypt(sdk: ZamaSDK): DecryptValues {
  return (inputs, options) => sdk.decryption.decryptValues(inputs, options);
}

const noAccount = (): (() => void) => () => undefined;

/** Whose values a handle cache holds: one wallet, on one chain, for one contract. */
export interface HandleCacheScope {
  readonly chainId: number;
  /** The wallet, lower case. */
  readonly wallet: Hex;
  /** The contract the handles belong to, lower case. */
  readonly contractAddress: Hex;
}

/**
 * The handle cache of a scope, or undefined when there is none for it. The app provides one
 * through `HandleCacheContext` (the sealed cache of docs/adr/0024-hybrid-supabase.md); without
 * a provider every handle goes to the relayer, as before.
 */
export type HandleCacheSource = (scope: HandleCacheScope) => HandleCache | undefined;

/** Where the decryption hooks find the handle cache of the connected wallet. */
export const HandleCacheContext = createContext<HandleCacheSource | undefined>(undefined);

/** The connected wallet account of the SDK's signer: decryption waits for it. */
function useWalletAccount(
  sdk: ZamaSDK,
): { readonly chainId: number; readonly wallet: Hex } | undefined {
  const store = sdk.signer?.walletAccount;
  const subscribe = useCallback(
    (onChange: () => void) => (store === undefined ? noAccount() : store.subscribe(onChange)),
    [store],
  );
  const account = useSyncExternalStore(
    subscribe,
    () => store?.getSnapshot(),
    () => undefined,
  );
  const chainId = account?.chainId;
  const address = account?.address.toLowerCase() as Hex | undefined;
  return useMemo(
    () =>
      chainId === undefined || address === undefined ? undefined : { chainId, wallet: address },
    [chainId, address],
  );
}

/** The handle cache of the connected wallet for a contract, if the app provides one. */
function useHandleCache(
  account: { readonly chainId: number; readonly wallet: Hex } | undefined,
  contractAddress: Hex,
): HandleCache | undefined {
  const source = use(HandleCacheContext);
  if (source === undefined || account === undefined) return undefined;
  return source({ ...account, contractAddress: contractAddress.toLowerCase() as Hex });
}

/**
 * Decrypts encrypted integers of the connected wallet and keeps them current: a new handle is
 * decrypted as soon as it appears. An empty handle is zero and needs no decryption.
 *
 * It runs the user decryption that `useDecryptValues` of the Zama SDK wraps, with bounds the
 * hook does not offer: the handles go in requests of at most `DECRYPT_BATCH_HANDLES`, each with
 * a deadline (`DECRYPT_DEADLINE_MS`) after which it is aborted and the values read as slow, and
 * one shared flight per request, so the relayer is never asked twice for the same values at the
 * same time. A failed decryption is tried again every `SECRET_RETRY_MS`, or at once through
 * `retry`. Handles the app's handle cache knows (`HandleCacheContext`) are answered from it.
 *
 * @param contractAddress The contract the handles belong to.
 * @param handles The handles, or undefined for one that is not read yet.
 */
export function useSecretValues(
  contractAddress: Hex,
  handles: readonly (Hex | undefined)[],
): SecretValues {
  const sdk = useZamaSDK();
  const account = useWalletAccount(sdk);
  const wallet = account === undefined ? undefined : `${account.chainId}:${account.wallet}`;
  const cache = useHandleCache(account, contractAddress);
  const known = handles.filter((handle): handle is Hex => handle !== undefined);
  const encrypted = known.filter((handle) => !isEmptyHandle(handle));
  const decrypted = useQuery({
    // The values of a handle never change: the key names the handles, so a new handle is a
    // new query and an old one is never read again.
    queryKey: ['deeppull.secret-values', wallet, flightKey(contractAddress, encrypted)],
    queryFn: () =>
      decryptHandles(userDecrypt(sdk), contractAddress, encrypted, {
        deadlineMs: DECRYPT_DEADLINE_MS,
        flights: flightsOf(sdk),
        cache,
      }),
    enabled: encrypted.length > 0 && wallet !== undefined,
    staleTime: Infinity,
    // The decryption retries a fresh handle by itself; a failure waits for the next interval.
    retry: false,
    refetchInterval: (query) => (query.state.status === 'error' ? SECRET_RETRY_MS : false),
  });

  const { refetch } = decrypted;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const data = decrypted.data;
  const ready = known.length === handles.length && (encrypted.length === 0 || data !== undefined);
  return {
    values: ready
      ? known.map((handle) => (isEmptyHandle(handle) ? 0n : clearInteger(data?.[handle])))
      : undefined,
    isError: decrypted.isError,
    isSlow: decrypted.isError && isDecryptionTimeout(decrypted.error),
    retry,
  };
}

/** A publicly decryptable flag with the proof a contract verifies. */
export interface PublicFlagProof {
  readonly flag: boolean;
  /** The clear value, ABI encoded, as `FHE.checkSignatures` expects it. */
  readonly abiEncodedCleartexts: Hex;
  /** The KMS signatures for that clear value. */
  readonly decryptionProof: Hex;
}

/** Decryption on demand for the connected wallet, for values a transaction has just produced. */
export interface GameDecryption extends HandleDecryption {
  /** Decrypts a flag that the contract marked publicly decryptable, with its KMS proof. */
  readonly provePublicFlag: (handle: Hex) => Promise<PublicFlagProof>;
}

/**
 * Decryption on demand for one contract.
 *
 * @param contractAddress The contract the handles belong to.
 */
export function useGameDecryption(contractAddress: Hex): GameDecryption {
  const sdk = useZamaSDK();
  const cache = useHandleCache(useWalletAccount(sdk), contractAddress);
  // Public values go through the hook of the SDK, which also files them in its decrypt cache.
  const { mutateAsync: decryptPublicValues } = useDecryptPublicValues();
  return useMemo(
    () => ({
      // A transaction step has to await its decryption, and a query hook cannot be awaited:
      // this calls the method of the SDK that `useDecryptValues` wraps, in requests of at most
      // `DECRYPT_BATCH_HANDLES`, each bounded by the deadline and shared with any caller asking
      // for the same request meanwhile.
      decryptOwn: (handles) =>
        decryptOwnValues(userDecrypt(sdk), contractAddress, handles, {
          deadlineMs: DECRYPT_DEADLINE_MS,
          flights: flightsOf(sdk),
          cache,
        }),
      async provePublicFlag(handle) {
        const proof = await provePublicHandles(decryptPublicValues, [handle], DECRYPT_DEADLINE_MS);
        return {
          flag: clearBoolean(proof.values[0]),
          abiEncodedCleartexts: proof.abiEncodedCleartexts,
          decryptionProof: proof.decryptionProof,
        };
      },
      provePublicValues: (handles) =>
        provePublicHandles(decryptPublicValues, handles, DECRYPT_DEADLINE_MS),
    }),
    [sdk, contractAddress, decryptPublicValues, cache],
  );
}
