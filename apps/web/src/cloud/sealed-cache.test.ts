import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CloudBackend, SealedRow } from './backend.ts';
import { cacheKeyMessage, type CacheOwner } from './messages.ts';
import {
  SEALED_CACHE_LIMIT,
  SEALED_CACHE_VERSION,
  SealedHandleCache,
  decodeEntries,
  encodeEntries,
  openSealedCache,
} from './sealed-cache.ts';
import { deriveSealKey, fromBase64, seal, unseal, utf8 } from './sealed-crypto.ts';

/** Hardhat's well-known test key 1: public knowledge, worthless on any real network. */
const ACCOUNT = privateKeyToAccount(
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
);
const OWNER: CacheOwner = {
  chainId: 11155111,
  game: '0x00000000000000000000000000000000000000aa',
  wallet: ACCOUNT.address.toLowerCase(),
};

function handle(index: number): Hex {
  return `0x${index.toString(16).padStart(64, '0')}`;
}

/** The signature a deterministic wallet gives for the owner's cache key message. */
function keySignature(owner: CacheOwner = OWNER): Promise<Hex> {
  return ACCOUNT.signMessage({ message: cacheKeyMessage(owner) });
}

/** A backend that keeps one sealed row in memory. */
function memoryBackend(initial?: SealedRow) {
  let row = initial;
  const writeSealed = vi.fn<CloudBackend['writeSealed']>((_wallet, _place, next) => {
    row = next;
    return Promise.resolve();
  });
  const readSealed = vi.fn<CloudBackend['readSealed']>(() => Promise.resolve(row));
  const backend = { readSealed, writeSealed } as unknown as CloudBackend;
  return { backend, readSealed, writeSealed, row: () => row };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('seal and unseal', () => {
  it('opens what it sealed with the key of the same signature', async () => {
    const signature = await keySignature();
    // A deterministic wallet (RFC 6979) signs the fixed message the same way every time.
    expect(await keySignature()).toBe(signature);
    const key = await deriveSealKey(signature, OWNER);
    const blob = await seal(key, OWNER, utf8('hello'));
    const again = await deriveSealKey(signature, OWNER);
    const opened = await unseal(again, OWNER, blob);
    expect(new TextDecoder().decode(opened)).toBe('hello');
  });

  it('draws a fresh IV for every seal', async () => {
    const key = await deriveSealKey(await keySignature(), OWNER);
    const one = await seal(key, OWNER, utf8('same'));
    const two = await seal(key, OWNER, utf8('same'));
    expect(one.iv).not.toBe(two.iv);
    expect(fromBase64(one.iv)?.length).toBe(12);
  });

  it('does not open with another key, for another owner, or when damaged', async () => {
    const key = await deriveSealKey(await keySignature(), OWNER);
    const blob = await seal(key, OWNER, utf8('secret'));
    const otherOwner = { ...OWNER, chainId: 1 };
    const otherKey = await deriveSealKey(await keySignature(otherOwner), OWNER);
    expect(await unseal(otherKey, OWNER, blob)).toBeUndefined();
    expect(await unseal(key, otherOwner, blob)).toBeUndefined();
    const bytes = fromBase64(blob.ciphertext) ?? new Uint8Array();
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    const damaged = { ...blob, ciphertext: btoa(String.fromCharCode(...bytes)) };
    expect(await unseal(key, OWNER, damaged)).toBeUndefined();
    expect(await unseal(key, OWNER, { iv: '!!', ciphertext: '??' })).toBeUndefined();
  });

  it('refuses a signature that is not hex, without repeating it', async () => {
    const error = await deriveSealKey('0xnothex', OWNER).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain('nothex');
  });
});

describe('encodeEntries and decodeEntries', () => {
  it('round trips handles and values, and drops malformed entries', () => {
    const values = new Map([
      [handle(1), 7n],
      [handle(2), 2n ** 63n],
    ]);
    expect(decodeEntries(encodeEntries(values))).toEqual(values);
    const odd = utf8(
      JSON.stringify({
        v: 1,
        h: [
          [handle(3), '5'],
          ['0x12', '1'],
          [handle(4), '-1'],
        ],
      }),
    );
    expect(decodeEntries(odd)).toEqual(new Map([[handle(3), 5n]]));
    expect(decodeEntries(utf8(JSON.stringify({ v: 2, h: [] })))).toBeUndefined();
    expect(decodeEntries(utf8('not json'))).toBeUndefined();
  });
});

describe('SealedHandleCache', () => {
  it('reads by handle in any letter case and keeps the caller handle', async () => {
    const key = await deriveSealKey(await keySignature(), OWNER);
    const cache = new SealedHandleCache(OWNER, key, () => Promise.resolve());
    const upper = handle(10).toUpperCase().replace('0X', '0x') as Hex;
    cache.write(new Map([[upper, 3n]]));
    expect(cache.read([handle(10), handle(11)])).toEqual(new Map([[handle(10), 3n]]));
    cache.close();
  });

  it('seals and saves a moment after the last change, once, with ciphertext only', async () => {
    vi.useFakeTimers();
    const key = await deriveSealKey(await keySignature(), OWNER);
    const sink = vi.fn<(row: SealedRow) => Promise<void>>(() => Promise.resolve());
    const cache = new SealedHandleCache(OWNER, key, sink, 1_000);
    cache.write(new Map([[handle(1), 123456789n]]));
    await vi.advanceTimersByTimeAsync(500);
    cache.write(new Map([[handle(2), 987654321n]]));
    await vi.advanceTimersByTimeAsync(999);
    expect(sink).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await cache.flush();
    expect(sink).toHaveBeenCalledTimes(1);
    const row = sink.mock.calls[0]?.[0];
    expect(row?.version).toBe(SEALED_CACHE_VERSION);
    const sent = JSON.stringify(row);
    // Neither a handle nor a value leaves in clear.
    expect(sent).not.toContain('123456789');
    expect(sent).not.toContain('987654321');
    expect(sent).not.toContain(handle(1).slice(2));
    cache.close();
  });

  it('saves nothing for a value it already had, or after it was closed', async () => {
    vi.useFakeTimers();
    const key = await deriveSealKey(await keySignature(), OWNER);
    const sink = vi.fn(() => Promise.resolve());
    const cache = new SealedHandleCache(OWNER, key, sink, 10);
    cache.seed(new Map([[handle(1), 1n]]));
    cache.write(new Map([[handle(1), 1n]]));
    await vi.advanceTimersByTimeAsync(50);
    expect(sink).not.toHaveBeenCalled();
    cache.write(new Map([[handle(2), 2n]]));
    cache.close();
    await vi.advanceTimersByTimeAsync(50);
    expect(sink).not.toHaveBeenCalled();
    expect(cache.read([handle(1)])).toEqual(new Map());
  });

  it('keeps the newest handles when it grows past its limit', async () => {
    const key = await deriveSealKey(await keySignature(), OWNER);
    const cache = new SealedHandleCache(OWNER, key, () => Promise.resolve());
    const many = new Map<Hex, bigint>();
    for (let index = 1; index <= SEALED_CACHE_LIMIT + 5; index += 1) many.set(handle(index), 1n);
    cache.write(many);
    expect(cache.size).toBe(SEALED_CACHE_LIMIT);
    expect(cache.read([handle(1)]).size).toBe(0);
    expect(cache.read([handle(SEALED_CACHE_LIMIT + 5)]).size).toBe(1);
    cache.close();
  });

  it('belongs to its own wallet, chain, and game only', async () => {
    const key = await deriveSealKey(await keySignature(), OWNER);
    const cache = new SealedHandleCache(OWNER, key, () => Promise.resolve());
    expect(cache.belongsTo({ ...OWNER, wallet: OWNER.wallet.toUpperCase() })).toBe(true);
    expect(cache.belongsTo({ ...OWNER, chainId: 1 })).toBe(false);
    expect(cache.belongsTo({ ...OWNER, wallet: `0x${'1'.repeat(40)}` })).toBe(false);
    cache.close();
  });
});

describe('openSealedCache', () => {
  it('starts fresh without a row, then restores what it saved on another device', async () => {
    const memory = memoryBackend();
    const first = await openSealedCache(memory.backend, OWNER, await keySignature(), 10);
    expect(first.outcome).toBe('fresh');
    first.cache.write(new Map([[handle(1), 42n]]));
    await first.cache.flush();
    first.cache.close();
    expect(memory.writeSealed).toHaveBeenCalledWith(
      OWNER.wallet,
      { chainId: OWNER.chainId, game: OWNER.game },
      expect.objectContaining({ version: SEALED_CACHE_VERSION }),
    );

    const second = await openSealedCache(memory.backend, OWNER, await keySignature(), 10);
    expect(second.outcome).toBe('restored');
    expect(second.cache.read([handle(1)])).toEqual(new Map([[handle(1), 42n]]));
    second.cache.close();
  });

  it('discards a row another key sealed and starts fresh, replacing it at the next save', async () => {
    const memory = memoryBackend();
    const first = await openSealedCache(memory.backend, OWNER, await keySignature(), 10);
    first.cache.write(new Map([[handle(1), 42n]]));
    await first.cache.flush();
    first.cache.close();

    // A wallet that does not sign deterministically gives another signature, so another key.
    const other = await ACCOUNT.signMessage({ message: 'something else' });
    const second = await openSealedCache(memory.backend, OWNER, other, 10);
    expect(second.outcome).toBe('discarded');
    expect(second.cache.read([handle(1)]).size).toBe(0);
    second.cache.write(new Map([[handle(2), 7n]]));
    await second.cache.flush();
    second.cache.close();

    const third = await openSealedCache(memory.backend, OWNER, other, 10);
    expect(third.outcome).toBe('restored');
    expect(third.cache.read([handle(2)])).toEqual(new Map([[handle(2), 7n]]));
    third.cache.close();
  });

  it('starts fresh when the row cannot be read', async () => {
    const memory = memoryBackend();
    memory.readSealed.mockRejectedValueOnce(new Error('offline'));
    const opened = await openSealedCache(memory.backend, OWNER, await keySignature(), 10);
    expect(opened.outcome).toBe('fresh');
    opened.cache.close();
  });
});
