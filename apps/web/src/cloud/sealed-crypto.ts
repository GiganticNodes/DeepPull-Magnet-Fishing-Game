import type { Hex } from 'viem';

import type { CacheOwner } from './messages.ts';

/**
 * The cryptography of the sealed cache (docs/adr/0024-hybrid-supabase.md), on WebCrypto only.
 * HKDF-SHA-256 turns the wallet's signature of the cache key message into an AES-GCM-256 key
 * that cannot be exported and lives in memory only. AES-GCM seals the cache with a fresh 96-bit
 * IV each time and the owner as additional data, so a sealed row only opens for its own wallet,
 * chain, and game. Nothing here logs or returns a key, a signature, or a cleartext in an error.
 */

/** The HKDF salt. A new version means a new key. */
const HKDF_SALT = 'deeppull:sealed-cache:v1';

/** Bytes of an AES-GCM IV. */
const IV_BYTES = 12;

/** A sealed blob as the server stores it: base64 IV and ciphertext. */
export interface SealedBlob {
  readonly iv: string;
  readonly ciphertext: string;
}

/** UTF-8 bytes of a text. */
export function utf8(text: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(text);
  const bytes = new Uint8Array(encoded.length);
  bytes.set(encoded);
  return bytes;
}

/** Bytes of a `0x` hex string; undefined when it is not even-length hex. */
export function bytesOfHex(hex: string): Uint8Array<ArrayBuffer> | undefined {
  const body = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (body.length === 0 || body.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(body)) return undefined;
  const bytes = new Uint8Array(body.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(body.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Bytes of base64; undefined for anything that is not base64. */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> | undefined {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return undefined;
  }
}

/** The owner as one string: the HKDF info and the AES-GCM additional data. */
export function ownerLabel(owner: CacheOwner): string {
  return `${owner.chainId.toString()}:${owner.game.toLowerCase()}:${owner.wallet.toLowerCase()}`;
}

/** Thrown when a signature cannot make a key. Its message holds nothing of the signature. */
export class SealKeyError extends Error {
  override readonly name = 'SealKeyError';

  constructor() {
    super('The signature cannot make a sealed cache key.');
  }
}

/**
 * The sealed cache key of an owner, from the wallet's signature of `cacheKeyMessage(owner)`.
 * The key cannot be exported.
 */
export async function deriveSealKey(signature: Hex, owner: CacheOwner): Promise<CryptoKey> {
  const material = bytesOfHex(signature);
  if (material === undefined) throw new SealKeyError();
  const base = await crypto.subtle.importKey('raw', material, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8(HKDF_SALT), info: utf8(ownerLabel(owner)) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Seals bytes for an owner with a fresh IV. */
export async function seal(
  key: CryptoKey,
  owner: CacheOwner,
  plaintext: Uint8Array<ArrayBuffer>,
): Promise<SealedBlob> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8(ownerLabel(owner)) },
    key,
    plaintext,
  );
  return { iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(sealed)) };
}

/**
 * Opens a sealed blob, or undefined when it does not open: another key (the wallet signed
 * differently this time), another owner, or damaged data.
 */
export async function unseal(
  key: CryptoKey,
  owner: CacheOwner,
  blob: SealedBlob,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const iv = fromBase64(blob.iv);
  const ciphertext = fromBase64(blob.ciphertext);
  if (iv === undefined || ciphertext === undefined || iv.length !== IV_BYTES) return undefined;
  try {
    const opened = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: utf8(ownerLabel(owner)) },
      key,
      ciphertext,
    );
    return new Uint8Array(opened);
  } catch {
    return undefined;
  }
}
