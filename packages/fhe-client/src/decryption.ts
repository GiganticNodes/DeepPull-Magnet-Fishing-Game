import { useDecryptPublicValues, useDecryptValues, useZamaSDK } from '@zama-fhe/react-sdk';
import { useMemo } from 'react';
import type { Hex } from 'viem';

import { clearBoolean, clearInteger, isEmptyHandle } from './clear-values.ts';
import { FRESH_HANDLE_RETRY, retrying } from './retry.ts';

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
}

/**
 * Decrypts encrypted integers of the connected wallet and keeps them current: a new handle is
 * decrypted as soon as it appears. An empty handle is zero and needs no decryption.
 *
 * @param contractAddress The contract the handles belong to.
 * @param handles The handles, or undefined for one that is not read yet.
 */
export function useSecretValues(
  contractAddress: Hex,
  handles: readonly (Hex | undefined)[],
): SecretValues {
  const known = handles.filter((handle): handle is Hex => handle !== undefined);
  const encrypted = known.filter((handle) => !isEmptyHandle(handle));
  const decrypted = useDecryptValues(
    encrypted.map((encryptedValue) => ({ encryptedValue, contractAddress })),
    { enabled: encrypted.length > 0 },
  );

  const data = decrypted.data;
  const ready = known.length === handles.length && (encrypted.length === 0 || data !== undefined);
  return {
    values: ready
      ? known.map((handle) => (isEmptyHandle(handle) ? 0n : clearInteger(data?.[handle])))
      : undefined,
    isError: decrypted.isError,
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
export interface GameDecryption {
  /**
   * Decrypts integers the connected wallet may read, in the order of the handles. It asks
   * again while the coprocessors are still computing a fresh handle.
   */
  readonly decryptOwn: (handles: readonly Hex[]) => Promise<bigint[]>;
  /** Decrypts a flag that the contract marked publicly decryptable, with its KMS proof. */
  readonly provePublicFlag: (handle: Hex) => Promise<PublicFlagProof>;
  /**
   * Decrypts several publicly decryptable values with one KMS proof. Pass the handles in the
   * order the contract lists them for `FHE.checkSignatures`.
   */
  readonly provePublicValues: (handles: readonly Hex[]) => Promise<PublicValuesProof>;
}

/**
 * Decryption on demand for one contract.
 *
 * @param contractAddress The contract the handles belong to.
 */
export function useGameDecryption(contractAddress: Hex): GameDecryption {
  const sdk = useZamaSDK();
  // Public values go through the hook of the SDK, which also files them in its decrypt cache.
  const { mutateAsync: decryptPublicValues } = useDecryptPublicValues();
  return useMemo(
    () => ({
      // A transaction step has to await its decryption, and a query hook cannot be awaited:
      // this calls the method of the SDK that `useDecryptValues` wraps.
      async decryptOwn(handles) {
        const encrypted = handles.filter((handle) => !isEmptyHandle(handle));
        const values: Readonly<Record<Hex, unknown>> =
          encrypted.length === 0
            ? {}
            : await retrying(
                () =>
                  sdk.decryption.decryptValues(
                    encrypted.map((encryptedValue) => ({ encryptedValue, contractAddress })),
                  ),
                FRESH_HANDLE_RETRY,
              );
        return handles.map((handle) => (isEmptyHandle(handle) ? 0n : clearInteger(values[handle])));
      },
      async provePublicFlag(handle) {
        const result = await retrying(() => decryptPublicValues([handle]), FRESH_HANDLE_RETRY);
        return {
          flag: clearBoolean(result.clearValues[handle]),
          abiEncodedCleartexts: result.abiEncodedClearValues,
          decryptionProof: result.decryptionProof,
        };
      },
      async provePublicValues(handles) {
        const result = await retrying(() => decryptPublicValues([...handles]), FRESH_HANDLE_RETRY);
        return {
          values: handles.map((handle) => clearInteger(result.clearValues[handle])),
          abiEncodedCleartexts: result.abiEncodedClearValues,
          decryptionProof: result.decryptionProof,
        };
      },
    }),
    [sdk, contractAddress, decryptPublicValues],
  );
}
