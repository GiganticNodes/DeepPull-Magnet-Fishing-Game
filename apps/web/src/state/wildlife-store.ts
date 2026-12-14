import { create } from 'zustand';

import {
  WILDLIFE_SPECIES,
  parseSeen,
  serializeSeen,
  wildlifeStorageKey,
  type SpeciesId,
} from '../knowledge/wildlife.ts';
import { emitSound } from '../systems/audio/sound-bus.ts';

/**
 * The species the player of this tab has seen (PRD 8.16 wildlife journal). The world marks a
 * species when the player comes close to one (`entities/animals`); the journal reads it. The
 * seen species are not confidential (CLAUDE.md section 9: animals never depend on game state),
 * so they are kept in `localStorage` per player, wallet, season instance, and chain. Every read
 * and write is guarded: blocked storage keeps the sightings of this visit only.
 */

export type WildlifeStorage = Pick<Storage, 'getItem' | 'setItem'>;

interface WildlifeState {
  /** `chainId:game:wallet` of the player the sightings belong to. */
  readonly scope: string | undefined;
  readonly seen: ReadonlySet<SpeciesId>;
  /** Makes `scope` the current player, with its stored sightings. */
  readonly enter: (scope: string, storage: WildlifeStorage | undefined) => void;
  /** Forgets the player: nothing is marked until the next `enter`. */
  readonly leave: () => void;
  /** Marks a species as seen. Returns true when it was new. */
  readonly see: (species: SpeciesId) => boolean;
  /**
   * Adds species seen on another device ("Sync across devices"), when `scope` is still the
   * current player. No sound plays: nothing was seen here. Returns true when any was new.
   */
  readonly adopt: (scope: string, species: Iterable<SpeciesId>) => boolean;
}

let storageInUse: WildlifeStorage | undefined;

function load(storage: WildlifeStorage | undefined, scope: string): Set<SpeciesId> {
  if (storage === undefined) return new Set();
  try {
    const stored = storage.getItem(wildlifeStorageKey(scope));
    return stored === null ? new Set() : parseSeen(JSON.parse(stored));
  } catch {
    return new Set();
  }
}

function save(scope: string, seen: ReadonlySet<SpeciesId>): void {
  if (storageInUse === undefined) return;
  try {
    storageInUse.setItem(wildlifeStorageKey(scope), JSON.stringify(serializeSeen(seen)));
  } catch {
    // Blocked storage or a full quota: the sighting lasts for this visit.
  }
}

export const useWildlifeStore = create<WildlifeState>()((set, get) => ({
  scope: undefined,
  seen: new Set(),
  enter(scope, storage) {
    if (get().scope === scope && storageInUse === storage) return;
    storageInUse = storage;
    set({ scope, seen: load(storage, scope) });
  },
  leave() {
    storageInUse = undefined;
    set({ scope: undefined, seen: new Set() });
  },
  see(species) {
    const { scope, seen } = get();
    if (scope === undefined || seen.has(species)) return false;
    const next = new Set(seen);
    next.add(species);
    save(scope, next);
    set({ seen: next });
    // The last species completes the journal: the Naturalist badge (PRD 8.16).
    if (next.size === WILDLIFE_SPECIES.length) emitSound('badge-unlocked');
    return true;
  },
  adopt(scope, species) {
    const { scope: current, seen } = get();
    if (current !== scope) return false;
    const next = new Set(seen);
    for (const id of species) next.add(id);
    if (next.size === seen.size) return false;
    save(scope, next);
    set({ seen: next });
    return true;
  },
}));

/** `localStorage`, when this browser lets the page use it. */
export function browserWildlifeStorage(): WildlifeStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}
