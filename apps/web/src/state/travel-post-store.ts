import { create } from 'zustand';

import {
  TRAVEL_POST_IDS,
  isTravelPostId,
  type TravelPostId,
} from '../systems/fast-travel/travel-posts.ts';

/**
 * The travel posts the player of this tab has marked (ADR 0011). The world marks a post when the
 * player uses it ("Mark this spot"); the map and the minimap show the marked ones, and fast
 * travel leads only to them. Which posts a player marked is not confidential (it is where the
 * player walked, public layout only, and never decides an outcome), so it is kept in
 * `localStorage` per player: wallet, season instance, and chain (`playerScope`). Every read and
 * write is guarded: blocked storage keeps the marks of this visit only.
 */

export type TravelPostStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** A change of shape gets a new version, and old values are dropped. */
export const TRAVEL_POST_STORAGE_PREFIX = 'deeppull:travel-posts:v1:';

/** The key of a player, from `playerScope` (`chainId:game:wallet`, lower case). */
export function travelPostStorageKey(scope: string): string {
  return `${TRAVEL_POST_STORAGE_PREFIX}${scope}`;
}

/** Marked posts from stored JSON: a list of post ids. Unknown ids and other shapes are dropped. */
export function parseMarked(raw: unknown): Set<TravelPostId> {
  if (!Array.isArray(raw)) return new Set();
  return new Set(raw.filter(isTravelPostId));
}

/** The marked posts as stored: their ids in the order of the posts. */
export function serializeMarked(marked: ReadonlySet<TravelPostId>): TravelPostId[] {
  return TRAVEL_POST_IDS.filter((id) => marked.has(id));
}

interface TravelPostState {
  /** `chainId:game:wallet` of the player the marks belong to. */
  readonly scope: string | undefined;
  readonly marked: ReadonlySet<TravelPostId>;
  /** Makes `scope` the current player, with its stored marks. */
  readonly enter: (scope: string, storage: TravelPostStorage | undefined) => void;
  /** Forgets the player: nothing is marked until the next `enter`. */
  readonly leave: () => void;
  /** Marks a post. Returns true when it was new. */
  readonly mark: (id: TravelPostId) => boolean;
  /**
   * Adds posts marked on another device ("Sync across devices"), when `scope` is still the
   * current player. Returns true when any was new.
   */
  readonly adopt: (scope: string, ids: Iterable<TravelPostId>) => boolean;
}

let storageInUse: TravelPostStorage | undefined;

function load(storage: TravelPostStorage | undefined, scope: string): Set<TravelPostId> {
  if (storage === undefined) return new Set();
  try {
    const stored = storage.getItem(travelPostStorageKey(scope));
    return stored === null ? new Set() : parseMarked(JSON.parse(stored));
  } catch {
    return new Set();
  }
}

function save(scope: string, marked: ReadonlySet<TravelPostId>): void {
  if (storageInUse === undefined) return;
  try {
    storageInUse.setItem(travelPostStorageKey(scope), JSON.stringify(serializeMarked(marked)));
  } catch {
    // Blocked storage or a full quota: the mark lasts for this visit.
  }
}

export const useTravelPostStore = create<TravelPostState>()((set, get) => ({
  scope: undefined,
  marked: new Set(),
  enter(scope, storage) {
    if (get().scope === scope && storageInUse === storage) return;
    storageInUse = storage;
    set({ scope, marked: load(storage, scope) });
  },
  leave() {
    storageInUse = undefined;
    set({ scope: undefined, marked: new Set() });
  },
  mark(id) {
    const { scope, marked } = get();
    if (scope === undefined || marked.has(id)) return false;
    const next = new Set(marked);
    next.add(id);
    save(scope, next);
    set({ marked: next });
    return true;
  },
  adopt(scope, ids) {
    const { scope: current, marked } = get();
    if (current !== scope) return false;
    const next = new Set(marked);
    for (const id of ids) next.add(id);
    if (next.size === marked.size) return false;
    save(scope, next);
    set({ marked: next });
    return true;
  },
}));

/** `localStorage`, when this browser lets the page use it. */
export function browserTravelPostStorage(): TravelPostStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}
