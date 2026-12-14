import type { HandleCache } from '@deeppull/fhe-client';
import type { Hex } from 'viem';

import type { CloudBackend, SealedRow } from './backend.ts';
import type { CacheOwner } from './messages.ts';
import { deriveSealKey, seal, unseal, utf8 } from './sealed-crypto.ts';

/**
 * The sealed cache of decrypted values (docs/adr/0024-hybrid-supabase.md). The clear values live
 * in a map in memory; the server only ever receives that map sealed with AES-GCM under a key
 * the wallet's own signature derives in memory. Nothing of it is written to `localStorage` or
 * IndexedDB. Only values the user decryption returned for the wallet are written to it
 * (`@deeppull/fhe-client` writes nothing else), which are exactly the handles the ACL matrix
 * lets the wallet read (CLAUDE.md section 7 rule 2).
 *
 * Values are kept by handle: a handle names one ciphertext, so a changed value has a new handle
 * and a cached value can never be stale.
 */

/** The version of the sealed payload. Another version is discarded. */
export const SEALED_CACHE_VERSION = 1;

/** Handles kept at most; the oldest go first. A cast record has three. */
export const SEALED_CACHE_LIMIT = 6_000;

/** After a new value, how long the cache waits for more before it seals and saves, in ms. */
export const SEAL_DEBOUNCE_MS = 4_000;

const HANDLE = /^0x[0-9a-f]{64}$/;

/** The payload of a sealed cache: `[handle, decimal value]` pairs, oldest first. */
export function encodeEntries(values: ReadonlyMap<string, bigint>): Uint8Array<ArrayBuffer> {
  const entries = [...values].map(([handle, value]) => [handle, value.toString()]);
  return utf8(JSON.stringify({ v: SEALED_CACHE_VERSION, h: entries }));
}

/** The entries of a payload, or undefined when it is not one of this version. */
export function decodeEntries(bytes: Uint8Array): Map<string, bigint> | undefined {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof parsed !== 'object' || parsed === null || !('h' in parsed) || !('v' in parsed)) {
      return undefined;
    }
    if (parsed.v !== SEALED_CACHE_VERSION || !Array.isArray(parsed.h)) return undefined;
    const values = new Map<string, bigint>();
    for (const entry of parsed.h as unknown[]) {
      if (!Array.isArray(entry) || entry.length !== 2) continue;
      const [handle, value] = entry as unknown[];
      if (typeof handle !== 'string' || !HANDLE.test(handle)) continue;
      if (typeof value !== 'string' || !/^\d+$/.test(value)) continue;
      values.set(handle, BigInt(value));
    }
    return values;
  } catch {
    return undefined;
  }
}

/** Where a sealed cache saves itself: the sealed row, best effort. */
export type SealedSink = (row: SealedRow) => Promise<void>;

/** The in-memory handle cache of one owner, sealed and saved a moment after it changes. */
export class SealedHandleCache implements HandleCache {
  readonly owner: CacheOwner;
  readonly #key: CryptoKey;
  readonly #sink: SealedSink;
  readonly #debounceMs: number;
  #values = new Map<string, bigint>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #dirty = false;
  #closed = false;
  #saving: Promise<void> = Promise.resolve();

  constructor(
    owner: CacheOwner,
    key: CryptoKey,
    sink: SealedSink,
    debounceMs: number = SEAL_DEBOUNCE_MS,
  ) {
    this.owner = owner;
    this.#key = key;
    this.#sink = sink;
    this.#debounceMs = debounceMs;
  }

  /** True when the cache belongs to this wallet, chain, and game. */
  belongsTo(owner: CacheOwner): boolean {
    return (
      owner.chainId === this.owner.chainId &&
      owner.game.toLowerCase() === this.owner.game.toLowerCase() &&
      owner.wallet.toLowerCase() === this.owner.wallet.toLowerCase()
    );
  }

  /** How many handles the cache holds. */
  get size(): number {
    return this.#values.size;
  }

  readonly read = (handles: readonly Hex[]): ReadonlyMap<Hex, bigint> => {
    const found = new Map<Hex, bigint>();
    if (this.#closed) return found;
    for (const handle of handles) {
      const value = this.#values.get(handle.toLowerCase());
      if (value !== undefined) found.set(handle, value);
    }
    return found;
  };

  readonly write = (values: ReadonlyMap<Hex, bigint>): void => {
    if (this.#closed) return;
    let changed = false;
    for (const [handle, value] of values) {
      const key = handle.toLowerCase();
      if (!HANDLE.test(key) || value < 0n) continue;
      if (this.#values.get(key) === value) continue;
      // Re-inserting moves the handle to the newest end.
      this.#values.delete(key);
      this.#values.set(key, value);
      changed = true;
    }
    if (!changed) return;
    this.#trim();
    this.#dirty = true;
    this.#schedule();
  };

  /** Takes the values that were unsealed from the server, without saving them again. */
  seed(values: ReadonlyMap<string, bigint>): void {
    if (this.#closed) return;
    const merged = new Map<string, bigint>(values);
    for (const [handle, value] of this.#values) {
      merged.delete(handle);
      merged.set(handle, value);
    }
    this.#values = merged;
    this.#trim();
  }

  /** Seals and saves now, when anything changed since the last save. */
  flush(): Promise<void> {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    if (!this.#dirty || this.#closed) return this.#saving;
    this.#dirty = false;
    const snapshot = new Map(this.#values);
    this.#saving = this.#saving
      .then(async () => {
        const blob = await seal(this.#key, this.owner, encodeEntries(snapshot));
        if (this.#closed) return;
        await this.#sink({ ...blob, version: SEALED_CACHE_VERSION });
      })
      .catch(() => {
        // Best effort: the values stay in memory and are saved with the next change.
        this.#dirty = true;
      });
    return this.#saving;
  }

  /** Forgets every value and the key's use: nothing more is read, written, or saved. */
  close(): void {
    this.#closed = true;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#values.clear();
  }

  #trim(): void {
    while (this.#values.size > SEALED_CACHE_LIMIT) {
      const oldest = this.#values.keys().next();
      if (oldest.done === true) break;
      this.#values.delete(oldest.value);
    }
  }

  #schedule(): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.flush();
    }, this.#debounceMs);
  }
}

/** How an unlock went: whether the saved values opened, for the settings text. */
export type UnlockOutcome = 'restored' | 'fresh' | 'discarded';

/**
 * Opens the sealed cache of an owner with the wallet's signature of the cache key message: the
 * saved row is fetched and unsealed into memory. A row that does not open (the wallet signed
 * differently this time, or the data is damaged) is discarded and the cache starts empty; it is
 * replaced at the next save. A failed read also starts empty, without replacing anything until
 * a new value comes.
 */
export async function openSealedCache(
  backend: CloudBackend,
  owner: CacheOwner,
  signature: Hex,
  debounceMs: number = SEAL_DEBOUNCE_MS,
): Promise<{ readonly cache: SealedHandleCache; readonly outcome: UnlockOutcome }> {
  const key = await deriveSealKey(signature, owner);
  const wallet = owner.wallet.toLowerCase() as Hex;
  const place = { chainId: owner.chainId, game: owner.game.toLowerCase() };
  const cache = new SealedHandleCache(
    owner,
    key,
    (row) => backend.writeSealed(wallet, place, row),
    debounceMs,
  );
  let row: SealedRow | undefined;
  try {
    row = await backend.readSealed(wallet, place);
  } catch {
    return { cache, outcome: 'fresh' };
  }
  if (row === undefined) return { cache, outcome: 'fresh' };
  const opened = row.version === SEALED_CACHE_VERSION ? await unseal(key, owner, row) : undefined;
  const values = opened === undefined ? undefined : decodeEntries(opened);
  if (values === undefined) return { cache, outcome: 'discarded' };
  cache.seed(values);
  return { cache, outcome: 'restored' };
}
