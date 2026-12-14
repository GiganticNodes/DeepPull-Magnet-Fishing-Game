import type { DecryptInput } from '@zama-fhe/sdk';
import type { Hex } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import { EMPTY_HANDLE } from '../src/clear-values.ts';
import {
  DECRYPT_BATCH_HANDLES,
  decryptHandles,
  decryptOwnValues,
  type DecryptValues,
  type HandleCache,
} from '../src/handle-decryption.ts';

const GAME: Hex = '0x00000000000000000000000000000000000000aa';

function handle(index: number): Hex {
  return `0x${index.toString(16).padStart(64, '0')}`;
}

function valueOf(of: Hex): bigint {
  return BigInt(of) * 10n;
}

function requested(inputs: readonly DecryptInput[]): Hex[] {
  return inputs.map((input) => input.encryptedValue);
}

/** A relayer that answers every request at once with `valueOf` of each handle. */
function answeringRelayer() {
  return vi.fn<DecryptValues>((inputs) =>
    Promise.resolve(Object.fromEntries(requested(inputs).map((asked) => [asked, valueOf(asked)]))),
  );
}

/** A handle cache over a plain map, as the app's sealed cache keeps it in memory. */
function mapCache(initial: readonly (readonly [Hex, bigint])[] = []) {
  const values = new Map<Hex, bigint>(initial);
  const writes: Map<Hex, bigint>[] = [];
  const cache: HandleCache = {
    read: (handles) => {
      const found = new Map<Hex, bigint>();
      for (const asked of handles) {
        const value = values.get(asked);
        if (value !== undefined) found.set(asked, value);
      }
      return found;
    },
    write: (fresh) => {
      writes.push(new Map(fresh));
      for (const [key, value] of fresh) values.set(key, value);
    },
  };
  return { cache, values, writes };
}

describe('decryptOwnValues with a handle cache', () => {
  it('sends only the handles the cache does not know, and keeps the order', async () => {
    const relayer = answeringRelayer();
    const a = handle(1);
    const b = handle(2);
    const c = handle(3);
    const { cache, writes } = mapCache([[b, 99n]]);

    const values = await decryptOwnValues(relayer, GAME, [c, EMPTY_HANDLE, b, a], { cache });

    expect(values).toEqual([valueOf(c), 0n, 99n, valueOf(a)]);
    expect(relayer).toHaveBeenCalledTimes(1);
    expect(requested(relayer.mock.calls[0]?.[0] ?? []).sort()).toEqual([a, c]);
    expect(writes).toEqual([
      new Map([
        [c, valueOf(c)],
        [a, valueOf(a)],
      ]),
    ]);
  });

  it('asks the relayer nothing when every handle is cached', async () => {
    const relayer = answeringRelayer();
    const a = handle(1);
    const { cache, writes } = mapCache([[a, 5n]]);
    await expect(decryptOwnValues(relayer, GAME, [a, a], { cache })).resolves.toEqual([5n, 5n]);
    expect(relayer).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it('answers a second call from the cache the first one filled', async () => {
    const relayer = answeringRelayer();
    const { cache } = mapCache();
    const handles = [handle(1), handle(2)];
    await decryptOwnValues(relayer, GAME, handles, { cache });
    await expect(decryptOwnValues(relayer, GAME, handles, { cache })).resolves.toEqual(
      handles.map(valueOf),
    );
    expect(relayer).toHaveBeenCalledTimes(1);
  });

  it('batches only the missing handles, at most 48 per request', async () => {
    const relayer = answeringRelayer();
    const handles = Array.from({ length: 100 }, (_, index) => handle(index + 1));
    const { cache } = mapCache(handles.slice(0, 40).map((cached) => [cached, 1n] as const));
    const values = await decryptOwnValues(relayer, GAME, handles, { cache });
    expect(values).toEqual([
      ...handles.slice(0, 40).map(() => 1n),
      ...handles.slice(40).map(valueOf),
    ]);
    const sizes = relayer.mock.calls.map((call) => call[0].length);
    expect(sizes).toEqual([DECRYPT_BATCH_HANDLES, 12]);
  });

  it('keeps the values of requests that finished when another fails, then throws', async () => {
    const handles = Array.from({ length: 60 }, (_, index) => handle(index + 1));
    // A permit error is never retried, so the failing request fails at once.
    const failure = Object.assign(new Error('No permit.'), { name: 'PermitMissingError' });
    const relayer = vi.fn<DecryptValues>((inputs) => {
      if (requested(inputs).includes(handle(1))) return Promise.reject(failure);
      return Promise.resolve(
        Object.fromEntries(requested(inputs).map((asked) => [asked, valueOf(asked)])),
      );
    });
    const { cache, values } = mapCache();
    await expect(decryptHandles(relayer, GAME, handles, { cache })).rejects.toBe(failure);
    // The first batch (48 handles) failed, the second (12) is cached.
    expect(values.size).toBe(12);
  });

  it('never caches a value that is not an integer', async () => {
    const a = handle(1);
    const relayer = vi.fn<DecryptValues>(() => Promise.resolve({ [a]: 'not a number' }));
    const { cache, writes } = mapCache();
    await expect(decryptOwnValues(relayer, GAME, [a], { cache })).rejects.toBeInstanceOf(TypeError);
    expect(writes).toEqual([]);
  });

  it('decrypts as before when the cache throws', async () => {
    const relayer = answeringRelayer();
    const a = handle(1);
    const broken: HandleCache = {
      read: () => {
        throw new Error('broken');
      },
      write: () => {
        throw new Error('broken');
      },
    };
    await expect(decryptOwnValues(relayer, GAME, [a], { cache: broken })).resolves.toEqual([
      valueOf(a),
    ]);
  });
});
