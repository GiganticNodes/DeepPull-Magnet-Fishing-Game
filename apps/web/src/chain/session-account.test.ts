import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createSessionAccount,
  forgetSessionAccount,
  indexedDbSessionKeyStore,
  KEY_STORE_TIMEOUT_MS,
  loadSessionAccount,
  memorySessionKeyStore,
  generateSessionKey,
  retiredScope,
  sessionStorageKey,
  type SessionScope,
} from './session-account.ts';

const scope: SessionScope = {
  chainId: 11_155_111,
  game: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  wallet: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
};

describe('session account', () => {
  it('has no account before one is created', async () => {
    expect(await loadSessionAccount(memorySessionKeyStore(), scope)).toBeUndefined();
  });

  it('creates an account and finds the same one again', async () => {
    const store = memorySessionKeyStore();
    const created = await createSessionAccount(store, scope);
    expect(created.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(created.address).not.toBe(scope.wallet);
    expect((await loadSessionAccount(store, scope))?.address).toBe(created.address);
  });

  it('keeps one key per wallet and per season instance', async () => {
    const store = memorySessionKeyStore();
    const first = await createSessionAccount(store, scope);
    const otherWallet = { ...scope, wallet: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' } as const;
    const otherSeason = { ...scope, game: '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512' } as const;
    const otherChain = { ...scope, chainId: 31_337 };
    for (const other of [otherWallet, otherSeason, otherChain]) {
      expect(await loadSessionAccount(store, other)).toBeUndefined();
    }
    const second = await createSessionAccount(store, otherWallet);
    expect(second.address).not.toBe(first.address);
    expect((await loadSessionAccount(store, scope))?.address).toBe(first.address);
  });

  it('finds the key whatever the letter case of the addresses', async () => {
    const store = memorySessionKeyStore();
    const created = await createSessionAccount(store, scope);
    const lower: SessionScope = {
      ...scope,
      game: scope.game.toLowerCase() as `0x${string}`,
      wallet: scope.wallet.toLowerCase() as `0x${string}`,
    };
    expect(sessionStorageKey(lower)).toBe(sessionStorageKey(scope));
    expect((await loadSessionAccount(store, lower))?.address).toBe(created.address);
  });

  it('replaces the key when a new account is created, and forgets it on request', async () => {
    const store = memorySessionKeyStore();
    const first = await createSessionAccount(store, scope);
    const second = await createSessionAccount(store, scope);
    expect(second.address).not.toBe(first.address);
    expect((await loadSessionAccount(store, scope))?.address).toBe(second.address);
    await forgetSessionAccount(store, scope);
    expect(await loadSessionAccount(store, scope)).toBeUndefined();
  });

  it('keeps a replaced key apart from the active one until it is forgotten', async () => {
    const store = memorySessionKeyStore();
    const active = await createSessionAccount(store, scope);
    const old = generateSessionKey();
    await store.save(retiredScope(scope), old.privateKey);
    expect(sessionStorageKey(retiredScope(scope))).toBe(`${sessionStorageKey(scope)}:retired`);
    expect((await loadSessionAccount(store, scope))?.address).toBe(active.address);
    expect((await loadSessionAccount(store, retiredScope(scope)))?.address).toBe(
      old.account.address,
    );
    await forgetSessionAccount(store, retiredScope(scope));
    expect(await loadSessionAccount(store, retiredScope(scope))).toBeUndefined();
    expect((await loadSessionAccount(store, scope))?.address).toBe(active.address);
  });

  it('gives a session account a nonce manager, so moves sent at once do not collide', () => {
    expect(generateSessionKey().account.nonceManager).toBeDefined();
  });
});

/** The open request of a fake browser database; the test decides when and how it answers. */
interface FakeOpenRequest {
  result: unknown;
  onupgradeneeded: (() => void) | null;
  onerror: (() => void) | null;
  onsuccess: (() => void) | null;
}

function fakeFactory(answer: (request: FakeOpenRequest) => void): IDBFactory {
  return {
    open: () => {
      const request: FakeOpenRequest = {
        result: undefined,
        onupgradeneeded: null,
        onerror: null,
        onsuccess: null,
      };
      queueMicrotask(() => {
        answer(request);
      });
      return request as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

/** A database whose key store holds `value` under every key. */
function databaseHolding(value: unknown) {
  return {
    close: () => undefined,
    transaction: () => {
      const transaction = {
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        objectStore: () => ({
          get: () => {
            queueMicrotask(() => transaction.oncomplete?.());
            return { result: value };
          },
        }),
      };
      return transaction;
    },
  };
}

describe('the browser key store with what older builds left (bug 120)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads no key from a value of another shape', async () => {
    const store = indexedDbSessionKeyStore(
      fakeFactory((request) => {
        request.result = databaseHolding({ old: 'shape' });
        request.onsuccess?.();
      }),
    );
    expect(await loadSessionAccount(store, scope)).toBeUndefined();
  });

  it('rejects instead of hanging when the database has no key store', async () => {
    const store = indexedDbSessionKeyStore(
      fakeFactory((request) => {
        request.result = {
          close: () => undefined,
          transaction: () => {
            throw new DOMException('One of the object stores was not found.', 'NotFoundError');
          },
        };
        request.onsuccess?.();
      }),
    );
    await expect(store.load(scope)).rejects.toThrow('another shape');
  });

  it('rejects when the database cannot be opened', async () => {
    const store = indexedDbSessionKeyStore(
      fakeFactory((request) => {
        request.onerror?.();
      }),
    );
    await expect(store.load(scope)).rejects.toThrow('could not be opened');
    const refusing = indexedDbSessionKeyStore({
      open: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    } as unknown as IDBFactory);
    await expect(refusing.load(scope)).rejects.toThrow('could not be opened');
  });

  it('rejects when the database never answers', async () => {
    vi.useFakeTimers();
    const store = indexedDbSessionKeyStore(fakeFactory(() => undefined));
    const loading = store.load(scope);
    const outcome = expect(loading).rejects.toThrow('did not answer');
    await vi.advanceTimersByTimeAsync(KEY_STORE_TIMEOUT_MS);
    await outcome;
  });
});
