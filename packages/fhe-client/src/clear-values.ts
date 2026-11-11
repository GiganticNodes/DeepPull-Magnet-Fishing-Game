import type { Hex } from 'viem';

/**
 * Helpers for encrypted handles and the values the Zama SDK decrypts them to. Error messages
 * here never contain a decrypted value: errors end up in logs.
 */

/** The handle of a value that was never written. The contract reads it as zero. */
export const EMPTY_HANDLE: Hex = `0x${'0'.repeat(64)}`;

export function isEmptyHandle(handle: Hex): boolean {
  return BigInt(handle) === 0n;
}

/** A decrypted unsigned integer as a `bigint`, whatever number type the SDK handed back. */
export function clearInteger(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'boolean') return value ? 1n : 0n;
  throw new TypeError('A decrypted value is not an integer.');
}

/** A decrypted flag as a `boolean`, whatever type the SDK handed back. */
export function clearBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 1n || value === 1) return true;
  if (value === 0n || value === 0) return false;
  throw new TypeError('A decrypted value is not a flag.');
}
