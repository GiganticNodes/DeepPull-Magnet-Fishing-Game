import { nonceManager, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';

/**
 * The session account: a key the browser holds so that gameplay needs no wallet popup
 * (PRD 13.4). The wallet authorizes its address with `register` or `setSession`.
 *
 * The key can only play the game for its wallet, holds only gas money, and never receives a
 * decryption right. It lives in IndexedDB and is never logged or sent anywhere.
 */

/** A session key belongs to one wallet in one season instance. */
export interface SessionScope {
  readonly chainId: number;
  readonly game: `0x${string}`;
  readonly wallet: `0x${string}`;
  /**
   * True for a key that was replaced and may still hold gas money. It is kept until that money
   * is back in the wallet.
   */
  readonly retired?: boolean;
}

/** Where session keys are kept. */
export interface SessionKeyStore {
  load(scope: SessionScope): Promise<Hex | undefined>;
  save(scope: SessionScope, privateKey: Hex): Promise<void>;
  remove(scope: SessionScope): Promise<void>;
}

/** The storage key of a scope. Addresses are compared without their letter case. */
export function sessionStorageKey(scope: SessionScope): string {
  const key = `${scope.chainId}:${scope.game.toLowerCase()}:${scope.wallet.toLowerCase()}`;
  return scope.retired === true ? `${key}:retired` : key;
}

/** The scope a replaced key of the same wallet is kept under. */
export function retiredScope(scope: SessionScope): SessionScope {
  return { ...scope, retired: true };
}

/** A store that forgets everything when the page goes away. For tests. */
export function memorySessionKeyStore(): SessionKeyStore {
  const keys = new Map<string, Hex>();
  return {
    load: (scope) => Promise.resolve(keys.get(sessionStorageKey(scope))),
    save: (scope, privateKey) => {
      keys.set(sessionStorageKey(scope), privateKey);
      return Promise.resolve();
    },
    remove: (scope) => {
      keys.delete(sessionStorageKey(scope));
      return Promise.resolve();
    },
  };
}

const DATABASE_NAME = 'deep-pull';
const KEY_STORE_NAME = 'session-keys';

/**
 * How long a request may wait for the browser database. IndexedDB answers in milliseconds; a
 * database that never answers (a damaged profile, another tab stuck in an upgrade) must not keep
 * the game on "Looking for your session key" forever, so the request fails and the player can
 * renew the session instead.
 */
export const KEY_STORE_TIMEOUT_MS = 10_000;

/**
 * Runs one request against the key store of the browser database. It always settles: a
 * database of another shape (left by an older build), a refused database, or one that never
 * answers rejects instead of leaving the promise pending.
 */
function withKeyStore<T>(
  factory: IDBFactory,
  mode: IDBTransactionMode,
  request: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (outcome: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      outcome();
    };
    const fail = (message: string) => {
      finish(() => {
        reject(new Error(message));
      });
    };
    const timer = setTimeout(() => {
      fail('The browser database for the session key did not answer.');
    }, KEY_STORE_TIMEOUT_MS);
    let opening: IDBOpenDBRequest;
    try {
      opening = factory.open(DATABASE_NAME, 1);
    } catch {
      // The browser refused the database (blocked storage).
      fail('The browser database for the session key could not be opened.');
      return;
    }
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore(KEY_STORE_NAME);
    };
    opening.onerror = () => {
      fail('The browser database for the session key could not be opened.');
    };
    opening.onsuccess = () => {
      const database = opening.result;
      if (settled) {
        database.close();
        return;
      }
      try {
        const transaction = database.transaction(KEY_STORE_NAME, mode);
        const pending = request(transaction.objectStore(KEY_STORE_NAME));
        transaction.oncomplete = () => {
          database.close();
          finish(() => {
            resolve(pending.result);
          });
        };
        transaction.onerror = () => {
          database.close();
          fail('The session key could not be read or written.');
        };
      } catch {
        // A database of the same name without the key store (an older or foreign shape).
        database.close();
        fail('The browser database for the session key has another shape.');
      }
    };
  });
}

/**
 * The store of the browser: IndexedDB, as PRD 13.4 asks.
 *
 * @param factory The browser's `indexedDB`; a fake in tests.
 */
export function indexedDbSessionKeyStore(factory?: IDBFactory): SessionKeyStore {
  const database = (): IDBFactory => factory ?? indexedDB;
  return {
    load: async (scope) => {
      const value: unknown = await withKeyStore(database(), 'readonly', (store) =>
        store.get(sessionStorageKey(scope)),
      );
      return typeof value === 'string' && value.startsWith('0x') ? (value as Hex) : undefined;
    },
    save: async (scope, privateKey) => {
      await withKeyStore(database(), 'readwrite', (store) =>
        store.put(privateKey, sessionStorageKey(scope)),
      );
    },
    remove: async (scope) => {
      await withKeyStore(database(), 'readwrite', (store) =>
        store.delete(sessionStorageKey(scope)),
      );
    },
  };
}

/**
 * The account of a session key. Several moves can be on their way at once (a cast and a
 * resumed purchase, for example), so the nonces come from viem's nonce manager instead of the
 * pending count of the node, which two sends can read at the same moment.
 */
function sessionAccountOf(privateKey: Hex): PrivateKeyAccount {
  return privateKeyToAccount(privateKey, { nonceManager });
}

/** The session account of a wallet in a season instance, when the browser holds one. */ export async function loadSessionAccount(
  store: SessionKeyStore,
  scope: SessionScope,
): Promise<PrivateKeyAccount | undefined> {
  const privateKey = await store.load(scope);
  return privateKey === undefined ? undefined : sessionAccountOf(privateKey);
}

/**
 * Creates a fresh session account and keeps its key. An older key of the same scope is
 * replaced: the wallet has to authorize the new address with `register` or `setSession`.
 */
export async function createSessionAccount(
  store: SessionKeyStore,
  scope: SessionScope,
): Promise<PrivateKeyAccount> {
  const privateKey = generatePrivateKey();
  await store.save(scope, privateKey);
  return sessionAccountOf(privateKey);
}

/** A fresh session key that is not stored yet. */
export function generateSessionKey(): { privateKey: Hex; account: PrivateKeyAccount } {
  const privateKey = generatePrivateKey();
  return { privateKey, account: sessionAccountOf(privateKey) };
}

/** Removes the session key of a scope from the browser. */
export async function forgetSessionAccount(
  store: SessionKeyStore,
  scope: SessionScope,
): Promise<void> {
  await store.remove(scope);
}
