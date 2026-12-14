import { serializeSeen, parseSeen, type SpeciesId } from '../knowledge/wildlife.ts';
import { playerScope } from '../state/player-store.ts';
import {
  hasStoredSettings,
  parseSyncedSettings,
  serializeSyncedSettings,
  syncedSettingsOf,
  useSettingsStore,
  type SettingsStorage,
  type SyncedSettings,
} from '../state/settings-store.ts';
import { parseMarked, serializeMarked, useTravelPostStore } from '../state/travel-post-store.ts';
import { useWildlifeStore } from '../state/wildlife-store.ts';
import type { TravelPostId } from '../systems/fast-travel/travel-posts.ts';
import { parseProgress, saveProgress } from '../systems/tutorial/progress-storage.ts';
import { progressOf } from '../systems/tutorial/tutorial.ts';
import { useTutorialStore } from '../systems/tutorial/tutorial-store.ts';
import { DEVICE_PLACE, type PrefKind, type PrefPlace } from './backend.ts';
import { syncChannel, type StampBook, type SyncChannel } from './prefs-sync.ts';

/**
 * The four stores the prefs sync carries, as sync channels. Each channel reads the store, and
 * puts a merged value back through the store (which writes its own `localStorage` key), so the
 * game sees a synced value exactly like one set in this browser.
 */

/** The stamp key of a kind at a place, for a wallet (device-wide settings have none). */
export function stampKey(kind: PrefKind, place: PrefPlace, wallet?: string): string {
  const owner = wallet === undefined ? '' : `:${wallet.toLowerCase()}`;
  return `${kind}:${place.chainId.toString()}:${place.game}${owner}`;
}

/** The settings key of the stamp book: settings are device-wide. */
export const SETTINGS_STAMP = stampKey('settings', DEVICE_PLACE);

function sameSettings(a: SyncedSettings, b: SyncedSettings): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Stamps every change of the synced settings in this browser, signed in or not: a change made
 * while sync was off still wins over an older row at the next sign-in.
 */
export function recordSettingsStamps(stamps: StampBook, now: () => number = Date.now): () => void {
  let last = syncedSettingsOf(useSettingsStore.getState());
  return useSettingsStore.subscribe((state) => {
    const next = syncedSettingsOf(state);
    if (sameSettings(next, last)) return;
    last = next;
    stamps.set(SETTINGS_STAMP, now());
  });
}

/** The settings channel: the device-wide row, newest wins. */
export function settingsChannel(storage: SettingsStorage | undefined): SyncChannel {
  return syncChannel<SyncedSettings>({
    kind: 'settings',
    place: DEVICE_PLACE,
    stampKey: SETTINGS_STAMP,
    current: () => syncedSettingsOf(useSettingsStore.getState()),
    parse: (raw) => parseSyncedSettings(raw, useSettingsStore.getState()),
    serialize: serializeSyncedSettings,
    merge: { mode: 'newest' },
    apply: (value) => {
      useSettingsStore.setState(value);
    },
    hasLocal: () => hasStoredSettings(storage),
    subscribe: (listener) => useSettingsStore.subscribe(listener),
  });
}

/** Whose per-player prefs a set of channels carries. */
export interface PlayerPlace {
  readonly chainId: number;
  /** The game contract, any letter case. */
  readonly game: string;
  /** The signed in wallet, any letter case. */
  readonly wallet: string;
}

function placeOf(player: PlayerPlace): PrefPlace {
  return { chainId: player.chainId, game: player.game.toLowerCase() };
}

/** The tutorial channel: steps done or skipped, union. */
export function tutorialChannel(
  player: PlayerPlace,
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
): SyncChannel {
  const scope = playerScope(player.chainId, player.game, player.wallet);
  const place = placeOf(player);
  return syncChannel<readonly number[]>({
    kind: 'tutorial',
    place,
    stampKey: stampKey('tutorial', place, player.wallet),
    current: () => {
      const state = useTutorialStore.getState();
      return state.scope === scope ? state.progress.done : undefined;
    },
    parse: (raw) => parseProgress(raw).done,
    serialize: (done) => [...done],
    merge: { mode: 'union', join: (local, remote) => progressOf([...local, ...remote]).done },
    apply: (done) => {
      const progress = progressOf([...done]);
      saveProgress(storage, scope, progress);
      if (useTutorialStore.getState().scope === scope) useTutorialStore.setState({ progress });
    },
    subscribe: (listener) => useTutorialStore.subscribe(listener),
  });
}

/** The travel posts channel: marked posts, union. */
export function travelPostChannel(player: PlayerPlace): SyncChannel {
  const scope = playerScope(player.chainId, player.game, player.wallet);
  const place = placeOf(player);
  return syncChannel<readonly TravelPostId[]>({
    kind: 'travel_posts',
    place,
    stampKey: stampKey('travel_posts', place, player.wallet),
    current: () => {
      const state = useTravelPostStore.getState();
      return state.scope === scope ? serializeMarked(state.marked) : undefined;
    },
    parse: (raw) => serializeMarked(parseMarked(raw)),
    serialize: (ids) => [...ids],
    merge: {
      mode: 'union',
      join: (local, remote) => serializeMarked(new Set([...local, ...remote])),
    },
    apply: (ids) => {
      useTravelPostStore.getState().adopt(scope, ids);
    },
    subscribe: (listener) => useTravelPostStore.subscribe(listener),
  });
}

/** The wildlife channel: species seen, union. */
export function wildlifeChannel(player: PlayerPlace): SyncChannel {
  const scope = playerScope(player.chainId, player.game, player.wallet);
  const place = placeOf(player);
  return syncChannel<readonly SpeciesId[]>({
    kind: 'wildlife',
    place,
    stampKey: stampKey('wildlife', place, player.wallet),
    current: () => {
      const state = useWildlifeStore.getState();
      return state.scope === scope ? serializeSeen(state.seen) : undefined;
    },
    parse: (raw) => serializeSeen(parseSeen(raw)),
    serialize: (species) => [...species],
    merge: {
      mode: 'union',
      join: (local, remote) => serializeSeen(new Set([...local, ...remote])),
    },
    apply: (species) => {
      useWildlifeStore.getState().adopt(scope, species);
    },
    subscribe: (listener) => useWildlifeStore.subscribe(listener),
  });
}

/** Every channel of a signed in player. */
export function playerChannels(
  player: PlayerPlace,
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
): SyncChannel[] {
  return [
    settingsChannel(storage),
    tutorialChannel(player, storage),
    travelPostChannel(player),
    wildlifeChannel(player),
  ];
}
