import type { Hex } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';

import type { CloudBackend, PrefPlace, PrefRow } from './backend.ts';
import {
  STAMPS_STORAGE_KEY,
  newestWins,
  startPrefsSync,
  storageStampBook,
  syncChannel,
  unionInOrder,
  type StampBook,
} from './prefs-sync.ts';

const WALLET: Hex = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const PLACE: PrefPlace = { chainId: 11155111, game: '0x00000000000000000000000000000000000000aa' };
const DEVICE: PrefPlace = { chainId: 0, game: '' };
const ORDER = ['a', 'b', 'c', 'd'] as const;
type Letter = (typeof ORDER)[number];

afterEach(() => {
  vi.useRealTimers();
});

describe('merge rules', () => {
  it('lets the newest settings win, and the local ones on a tie', () => {
    expect(newestWins('local', 10, 'remote', 20)).toEqual({
      value: 'remote',
      at: 20,
      from: 'remote',
    });
    expect(newestWins('local', 30, 'remote', 20)).toEqual({
      value: 'local',
      at: 30,
      from: 'local',
    });
    expect(newestWins('local', 20, 'remote', 20).from).toBe('local');
    // Never changed here (stamp 0): any row from the server wins.
    expect(newestWins('local', 0, 'remote', 1).from).toBe('remote');
  });

  it('joins lists without repeats, in the given order, dropping unknown items', () => {
    expect(unionInOrder<string>(ORDER, ['c', 'a'], ['b', 'a', 'z'])).toEqual(['a', 'b', 'c']);
    expect(unionInOrder<string>(ORDER, [], [])).toEqual([]);
  });
});

/** A memory stamp book. */
function stampBook(): StampBook & { readonly all: Map<string, number> } {
  const all = new Map<string, number>();
  return { all, get: (key) => all.get(key) ?? 0, set: (key, at) => all.set(key, at) };
}

/** A server in memory holding the rows of one wallet. */
function memoryServer(initial: PrefRow[] = []) {
  const rows = new Map(initial.map((row) => [`${row.kind}:${row.chainId}:${row.game}`, row]));
  const readPrefs = vi.fn<CloudBackend['readPrefs']>(() => Promise.resolve([...rows.values()]));
  const writePrefs = vi.fn<CloudBackend['writePrefs']>((_wallet, written) => {
    for (const row of written) rows.set(`${row.kind}:${row.chainId}:${row.game}`, row);
    return Promise.resolve();
  });
  const backend = { readPrefs, writePrefs } as unknown as CloudBackend;
  return { backend, readPrefs, writePrefs, rows };
}

/** A union store of letters, entered by a player scope like the travel post store. */
function letterStore() {
  return create<{ scope: string | undefined; items: readonly Letter[] }>()(() => ({
    scope: 'me',
    items: [],
  }));
}

function letterChannel(store: ReturnType<typeof letterStore>) {
  return syncChannel<readonly Letter[]>({
    kind: 'travel_posts',
    place: PLACE,
    stampKey: 'travel',
    current: () => (store.getState().scope === 'me' ? store.getState().items : undefined),
    parse: (raw) => unionInOrder<Letter>(ORDER, Array.isArray(raw) ? (raw as Letter[]) : []),
    serialize: (items) => [...items],
    merge: { mode: 'union', join: (local, remote) => unionInOrder(ORDER, local, remote) },
    apply: (items) => {
      store.setState({ items });
    },
    subscribe: (listener) => store.subscribe(listener),
  });
}

/** A newest-wins store of one volume, like the settings. */
function volumeStore(volume: number) {
  return create<{ volume: number }>()(() => ({ volume }));
}

function volumeChannel(store: ReturnType<typeof volumeStore>, hasLocal = true) {
  return syncChannel<number>({
    kind: 'settings',
    place: DEVICE,
    stampKey: 'settings',
    current: () => store.getState().volume,
    parse: (raw, local) => (typeof raw === 'number' ? raw : local),
    serialize: (volume) => volume,
    merge: { mode: 'newest' },
    apply: (volume) => {
      store.setState({ volume });
    },
    hasLocal: () => hasLocal,
    subscribe: (listener) => store.subscribe(listener),
  });
}

function row(kind: PrefRow['kind'], place: PrefPlace, data: unknown, at: number): PrefRow {
  return { kind, ...place, data, updatedAt: new Date(at).toISOString() };
}

describe('startPrefsSync', () => {
  it('pulls on start: unions the lists both ways', async () => {
    const server = memoryServer([row('travel_posts', PLACE, ['b', 'c'], 1_000)]);
    const store = letterStore();
    store.setState({ items: ['a', 'b'] });
    const sync = startPrefsSync({
      backend: server.backend,
      wallet: WALLET,
      channels: [letterChannel(store)],
      stamps: stampBook(),
      now: () => 5_000,
    });
    await sync.flush();
    expect(store.getState().items).toEqual(['a', 'b', 'c']);
    expect(server.rows.get(`travel_posts:${PLACE.chainId}:${PLACE.game}`)?.data).toEqual([
      'a',
      'b',
      'c',
    ]);
    sync.stop();
  });

  it('takes newer settings from the server and keeps newer local ones', async () => {
    const server = memoryServer([row('settings', DEVICE, 0.2, 2_000)]);
    const older = volumeStore(0.9);
    const stamps = stampBook();
    stamps.set('settings', 1_000);
    const sync = startPrefsSync({
      backend: server.backend,
      wallet: WALLET,
      channels: [volumeChannel(older)],
      stamps,
    });
    await sync.flush();
    expect(older.getState().volume).toBe(0.2);
    // The applied value carries the server's stamp, so it never looks newer than it is.
    expect(stamps.get('settings')).toBe(2_000);
    expect(server.writePrefs).not.toHaveBeenCalled();
    sync.stop();

    const newer = volumeStore(0.6);
    stamps.set('settings', 3_000);
    const again = startPrefsSync({
      backend: server.backend,
      wallet: WALLET,
      channels: [volumeChannel(newer)],
      stamps,
    });
    await again.flush();
    expect(newer.getState().volume).toBe(0.6);
    expect(server.writePrefs).toHaveBeenCalledWith(WALLET, [row('settings', DEVICE, 0.6, 3_000)]);
    again.stop();
  });

  it('does not push settings this browser never chose to an empty server', async () => {
    const server = memoryServer();
    const sync = startPrefsSync({
      backend: server.backend,
      wallet: WALLET,
      channels: [volumeChannel(volumeStore(0.8), false)],
      stamps: stampBook(),
    });
    await sync.flush();
    expect(server.writePrefs).not.toHaveBeenCalled();
    sync.stop();
  });

  it('pushes a local change once, a moment after the last one, read-merge-write', async () => {
    vi.useFakeTimers();
    const server = memoryServer();
    const store = letterStore();
    const stamps = stampBook();
    const sync = startPrefsSync({
      backend: server.backend,
      wallet: WALLET,
      channels: [letterChannel(store)],
      stamps,
      debounceMs: 2_000,
      now: () => 7_000,
    });
    await vi.advanceTimersByTimeAsync(0);
    server.readPrefs.mockClear();
    server.writePrefs.mockClear();

    store.setState({ items: ['a'] });
    await vi.advanceTimersByTimeAsync(1_000);
    // Meanwhile another device marked "d".
    server.rows.set(
      `travel_posts:${PLACE.chainId}:${PLACE.game}`,
      row('travel_posts', PLACE, ['d'], 6_000),
    );
    store.setState({ items: ['a', 'c'] });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(server.writePrefs).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await sync.flush();

    expect(server.readPrefs).toHaveBeenCalledTimes(1);
    expect(server.writePrefs).toHaveBeenCalledTimes(1);
    expect(store.getState().items).toEqual(['a', 'c', 'd']);
    expect(server.rows.get(`travel_posts:${PLACE.chainId}:${PLACE.game}`)?.data).toEqual([
      'a',
      'c',
      'd',
    ]);
    expect(stamps.get('travel')).toBe(7_000);
    sync.stop();
  });

  it('pulls a kind as soon as its store enters the player, not before', async () => {
    const server = memoryServer([row('travel_posts', PLACE, ['b'], 1_000)]);
    const store = letterStore();
    store.setState({ scope: undefined });
    const sync = startPrefsSync({
      backend: server.backend,
      wallet: WALLET,
      channels: [letterChannel(store)],
      stamps: stampBook(),
    });
    await sync.flush();
    expect(server.readPrefs).not.toHaveBeenCalled();
    store.setState({ scope: 'me', items: [] });
    await sync.flush();
    expect(store.getState().items).toEqual(['b']);
    sync.stop();
  });

  it('leaves the stores alone when the server fails, and stops cleanly', async () => {
    vi.useFakeTimers();
    const server = memoryServer();
    server.readPrefs.mockRejectedValue(new Error('offline'));
    const store = letterStore();
    store.setState({ items: ['a'] });
    const sync = startPrefsSync({
      backend: server.backend,
      wallet: WALLET,
      channels: [letterChannel(store)],
      stamps: stampBook(),
      debounceMs: 100,
    });
    await sync.flush();
    expect(store.getState().items).toEqual(['a']);
    sync.stop();
    store.setState({ items: ['a', 'b'] });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(server.readPrefs).toHaveBeenCalledTimes(1);
  });
});

describe('storageStampBook', () => {
  it('keeps stamps in storage, and in memory when storage is blocked', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };
    const book = storageStampBook(storage);
    book.set('settings:0:', 42);
    expect(storageStampBook(storage).get('settings:0:')).toBe(42);
    expect(JSON.parse(values.get(STAMPS_STORAGE_KEY) ?? '{}')).toEqual({ 'settings:0:': 42 });

    const blocked = storageStampBook({
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    blocked.set('k', 5);
    expect(blocked.get('k')).toBe(5);
  });
});
