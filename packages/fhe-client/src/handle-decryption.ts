import type { DecryptInput, DecryptPublicValuesResult } from '@zama-fhe/sdk';
import type { Hex } from 'viem';

import { clearInteger, isEmptyHandle } from './clear-values.ts';
import { FRESH_HANDLE_RETRY, retrying } from './retry.ts';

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
export type DecryptValues = (inputs: DecryptInput[]) => Promise<Readonly<Record<Hex, unknown>>>;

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
): Promise<bigint[]> {
  const encrypted = handles.filter((handle) => !isEmptyHandle(handle));
  const values: Readonly<Record<Hex, unknown>> =
    encrypted.length === 0
      ? {}
      : await retrying(
          () =>
            decryptValues(encrypted.map((encryptedValue) => ({ encryptedValue, contractAddress }))),
          FRESH_HANDLE_RETRY,
        );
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
): Promise<PublicValuesProof> {
  const result = await retrying(() => decryptPublicValues([...handles]), FRESH_HANDLE_RETRY);
  return {
    values: handles.map((handle) => clearInteger(result.clearValues[handle])),
    abiEncodedCleartexts: result.abiEncodedClearValues,
    decryptionProof: result.decryptionProof,
  };
}
