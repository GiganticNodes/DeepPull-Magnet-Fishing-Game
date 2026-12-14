import type { Hex } from 'viem';

import type { CloudBackend, PrefKind, PrefPlace, PrefRow } from './backend.ts';

/**
 * The prefs sync of "Sync across devices" (docs/adr/0024-hybrid-supabase.md): the settings, the
 * tutorial progress, the marked travel posts, and the wildlife journal travel between the
 * `localStorage` stores of this browser and `player_prefs`. None of them is confidential.
 *
 * Merge rules, per kind:
 * - **settings** (device-wide row): the newest change wins as a whole. A change is stamped with
 *   the time it was made in this browser (`StampBook`); the row carries the stamp it was written
 *   with. A tie keeps the local settings.
 * - **tutorial, travel posts, wildlife** (per wallet, chain, and game): the union. They only ever
 *   grow (a step done or skipped, a post marked, a species seen), so nothing is lost when two
 *   devices played in between.
 *
 * On start the sync pulls, merges, applies the result locally, and writes back what the server
 * lacks. A local change is pushed a moment later (`PREFS_DEBOUNCE_MS`), read-merge-write, so a
 * change made meanwhile on another device is kept. Everything is best effort: a failure leaves
 * the local stores as they are and the game as it was.
 */

/** After a local change, how long the sync waits for more before it pushes, in ms. */
export const PREFS_DEBOUNCE_MS = 2_000;

/** When the newest settings win: the winner and its stamp. A tie keeps the local value. */
export function newestWins<T>(
  local: T,
  localAt: number,
  remote: T,
  remoteAt: number,
): { readonly value: T; readonly at: number; readonly from: 'local' | 'remote' } {
  return remoteAt > localAt
    ? { value: remote, at: remoteAt, from: 'remote' }
    : { value: local, at: localAt, from: 'local' };
}

/** Every item of the lists, once each, in the order of `order`; unknown items are dropped. */
export function unionInOrder<T>(order: readonly T[], ...lists: readonly (readonly T[])[]): T[] {
  const present = new Set<T>();
  for (const list of lists) for (const item of list) present.add(item);
  return order.filter((item) => present.has(item));
}

/** When the player last changed each kind in this browser, in ms; kept in `localStorage`. */
export interface StampBook {
  readonly get: (key: string) => number;
  readonly set: (key: string, at: number) => void;
}

/** The storage key of the stamps. They hold times only, nothing of the game. */
export const STAMPS_STORAGE_KEY = 'deeppull:sync-stamps:v1';

/** A stamp book over a storage; blocked storage keeps the stamps of this visit. */
export function storageStampBook(
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
): StampBook {
  const memory = new Map<string, number>();
  const read = (): Record<string, unknown> => {
    try {
      const raw = storage?.getItem(STAMPS_STORAGE_KEY);
      const parsed: unknown = raw === null || raw === undefined ? {} : JSON.parse(raw);
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  };
  return {
    get(key) {
      const stored = read()[key];
      const fromStorage = typeof stored === 'number' && Number.isFinite(stored) ? stored : 0;
      return Math.max(fromStorage, memory.get(key) ?? 0);
    },
    set(key, at) {
      memory.set(key, at);
      try {
        storage?.setItem(STAMPS_STORAGE_KEY, JSON.stringify({ ...read(), [key]: at }));
      } catch {
        // Blocked storage or a full quota: the stamp lasts for this visit.
      }
    },
  };
}

/** How a kind merges. */
export type MergeRule<T> =
  | { readonly mode: 'newest' }
  | { readonly mode: 'union'; readonly join: (local: T, remote: T) => T };

/** One kind of prefs, as the sync sees its store. */
export interface ChannelSpec<T> {
  readonly kind: PrefKind;
  readonly place: PrefPlace;
  /** The key of its stamp in the `StampBook`. */
  readonly stampKey: string;
  /** The local value; undefined while the store holds another player (or none). */
  readonly current: () => T | undefined;
  /** A value from another device's JSON, checked; `local` fills what is missing. */
  readonly parse: (raw: unknown, local: T) => T;
  readonly serialize: (value: T) => unknown;
  readonly merge: MergeRule<T>;
  /** Puts a merged value into the store (and its `localStorage`). */
  readonly apply: (value: T) => void;
  /** True when this browser holds a value the player chose, even without a stamp. */
  readonly hasLocal?: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
}

/** What the sync needs of a channel, whatever its value type. */
export interface SyncChannel {
  readonly kind: PrefKind;
  readonly place: PrefPlace;
  readonly stampKey: string;
  /** The local value as JSON text, or undefined while the store holds another player. */
  readonly snapshot: () => string | undefined;
  /**
   * Merges a server row into the local value: applies the result locally when it differs, and
   * gives the row to write when the server lacks something.
   */
  readonly reconcile: (
    remote: PrefRow | undefined,
    localAt: number,
    now: number,
  ) => { readonly write: PrefRow | undefined; readonly appliedAt: number | undefined };
  readonly subscribe: (listener: () => void) => () => void;
}

function timeOf(iso: string): number {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? at : 0;
}

/** The sync channel of a kind. */
export function syncChannel<T>(spec: ChannelSpec<T>): SyncChannel {
  const text = (value: T): string => JSON.stringify(spec.serialize(value));
  const row = (value: T, at: number): PrefRow => ({
    kind: spec.kind,
    chainId: spec.place.chainId,
    game: spec.place.game,
    data: spec.serialize(value),
    updatedAt: new Date(at).toISOString(),
  });
  return {
    kind: spec.kind,
    place: spec.place,
    stampKey: spec.stampKey,
    subscribe: spec.subscribe,
    snapshot() {
      const value = spec.current();
      return value === undefined ? undefined : text(value);
    },
    reconcile(remote, localAt, now) {
      const local = spec.current();
      if (local === undefined) return { write: undefined, appliedAt: undefined };
      if (remote === undefined) {
        // Nothing on the server yet: offer what this browser holds, if the player made it.
        const chosen = localAt > 0 || (spec.hasLocal?.() ?? spec.merge.mode === 'union');
        return {
          write: chosen ? row(local, localAt > 0 ? localAt : now) : undefined,
          appliedAt: undefined,
        };
      }
      const remoteValue = spec.parse(remote.data, local);
      const remoteAt = timeOf(remote.updatedAt);
      if (spec.merge.mode === 'newest') {
        const winner = newestWins(local, localAt, remoteValue, remoteAt);
        if (winner.from === 'remote') {
          const differs = text(remoteValue) !== text(local);
          if (differs) spec.apply(remoteValue);
          return { write: undefined, appliedAt: differs ? remoteAt : undefined };
        }
        const behind = text(local) !== text(remoteValue);
        return {
          write: behind ? row(local, localAt > 0 ? localAt : now) : undefined,
          appliedAt: undefined,
        };
      }
      const merged = spec.merge.join(local, remoteValue);
      const changedHere = text(merged) !== text(local);
      if (changedHere) spec.apply(merged);
      const behind = text(merged) !== text(remoteValue);
      return {
        write: behind ? row(merged, now) : undefined,
        appliedAt: changedHere ? now : undefined,
      };
    },
  };
}

export interface PrefsSyncOptions {
  readonly backend: CloudBackend;
  /** The signed in wallet, lower case: every row is its own. */
  readonly wallet: Hex;
  readonly channels: readonly SyncChannel[];
  readonly stamps: StampBook;
  readonly debounceMs?: number;
  readonly now?: () => number;
}

export interface PrefsSync {
  /** Pushes pending changes now. Resolves when the round finished (or failed). */
  readonly flush: () => Promise<void>;
  /** Stops listening; nothing more is read or written. */
  readonly stop: () => void;
}

/** Starts the prefs sync of a signed in wallet: pulls at once, then follows local changes. */
export function startPrefsSync(options: PrefsSyncOptions): PrefsSync {
  const { backend, wallet, channels, stamps } = options;
  const debounceMs = options.debounceMs ?? PREFS_DEBOUNCE_MS;
  const now = options.now ?? Date.now;
  const seen = new Map<PrefKind, string | undefined>();
  const pending = new Set<SyncChannel>();
  let applying = false;
  let stopped = false;
  // A function, so the checks after an await see a stop that happened meanwhile.
  const isStopped = (): boolean => stopped;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let round: Promise<void> = Promise.resolve();

  const sync = async (batch: readonly SyncChannel[]): Promise<void> => {
    const ready = batch.filter((channel) => channel.snapshot() !== undefined);
    if (ready.length === 0 || isStopped()) return;
    const places = ready.map((channel) => channel.place);
    const rows = await backend.readPrefs(wallet, places);
    if (isStopped()) return;
    const writes: PrefRow[] = [];
    for (const channel of ready) {
      const remote = rows.find(
        (row) =>
          row.kind === channel.kind &&
          row.chainId === channel.place.chainId &&
          row.game === channel.place.game,
      );
      applying = true;
      let result: ReturnType<SyncChannel['reconcile']>;
      try {
        result = channel.reconcile(remote, stamps.get(channel.stampKey), now());
      } finally {
        applying = false;
      }
      seen.set(channel.kind, channel.snapshot());
      if (result.appliedAt !== undefined) stamps.set(channel.stampKey, result.appliedAt);
      if (result.write !== undefined) writes.push(result.write);
    }
    if (writes.length > 0 && !isStopped()) await backend.writePrefs(wallet, writes);
  };

  const run = (): Promise<void> => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const batch = [...pending];
    pending.clear();
    round = round
      .then(() => sync(batch))
      .catch(() => {
        // Best effort: the local stores stay as they are; the next change tries again.
      });
    return round;
  };

  const schedule = (channel: SyncChannel, at: 'now' | 'later'): void => {
    if (isStopped()) return;
    pending.add(channel);
    if (at === 'now') {
      void run();
      return;
    }
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void run(), debounceMs);
  };

  const unsubscribes = channels.map((channel) => {
    seen.set(channel.kind, channel.snapshot());
    return channel.subscribe(() => {
      if (applying || isStopped()) return;
      const before = seen.get(channel.kind);
      const after = channel.snapshot();
      if (after === before) return;
      seen.set(channel.kind, after);
      if (after === undefined) return;
      if (before === undefined) {
        // The store just entered this player: pull its kind at once.
        schedule(channel, 'now');
        return;
      }
      stamps.set(channel.stampKey, now());
      schedule(channel, 'later');
    });
  });

  for (const channel of channels) pending.add(channel);
  void run();

  return {
    flush: run,
    stop() {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      for (const unsubscribe of unsubscribes) unsubscribe();
    },
  };
}
