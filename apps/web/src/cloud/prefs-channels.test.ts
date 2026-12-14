import type { Hex } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { wildlifeStorageKey } from '../knowledge/wildlife.ts';
import { playerScope } from '../state/player-store.ts';
import { DEFAULT_MASTER, useSettingsStore } from '../state/settings-store.ts';
import { travelPostStorageKey, useTravelPostStore } from '../state/travel-post-store.ts';
import { useWildlifeStore } from '../state/wildlife-store.ts';
import { tutorialStorageKey } from '../systems/tutorial/progress-storage.ts';
import { useTutorialStore } from '../systems/tutorial/tutorial-store.ts';
import type { CloudBackend, PrefRow } from './backend.ts';
import {
  SETTINGS_STAMP,
  playerChannels,
  recordSettingsStamps,
  settingsChannel,
  stampKey,
} from './prefs-channels.ts';
import { startPrefsSync, type StampBook } from './prefs-sync.ts';

const WALLET: Hex = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const GAME = '0x00000000000000000000000000000000000000AA';
const CHAIN = 11155111;
const PLAYER = { chainId: CHAIN, game: GAME, wallet: WALLET };
const SCOPE = playerScope(CHAIN, GAME, WALLET);
const PLACE = { chainId: CHAIN, game: GAME.toLowerCase() };

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
  };
}

function stampBook(): StampBook {
  const all = new Map<string, number>();
  return { get: (key) => all.get(key) ?? 0, set: (key, at) => all.set(key, at) };
}

function server(rows: PrefRow[]) {
  const readPrefs = vi.fn<CloudBackend['readPrefs']>(() => Promise.resolve(rows));
  const writePrefs = vi.fn<CloudBackend['writePrefs']>(() => Promise.resolve());
  return { backend: { readPrefs, writePrefs } as unknown as CloudBackend, readPrefs, writePrefs };
}

const AT = '2026-12-14T09:00:00.000Z';

afterEach(() => {
  useTravelPostStore.getState().leave();
  useWildlifeStore.getState().leave();
  useTutorialStore.setState({ scope: undefined, progress: { done: [] } });
  useSettingsStore.getState().setMaster(DEFAULT_MASTER);
});

describe('player channels', () => {
  it('merges travel posts, wildlife, and tutorial steps from another device into the stores', async () => {
    const storage = memoryStorage();
    useTravelPostStore.getState().enter(SCOPE, storage);
    useTravelPostStore.getState().mark('town');
    useWildlifeStore.getState().enter(SCOPE, storage);
    useWildlifeStore.getState().see('duck');
    useTutorialStore.getState().enter(SCOPE, storage);
    useTutorialStore.getState().skip(5);

    const remote = server([
      { kind: 'travel_posts', ...PLACE, data: ['forest-lake', 'nowhere'], updatedAt: AT },
      { kind: 'wildlife', ...PLACE, data: ['chicken'], updatedAt: AT },
      { kind: 'tutorial', ...PLACE, data: [6, 99], updatedAt: AT },
    ]);
    const sync = startPrefsSync({
      backend: remote.backend,
      wallet: WALLET,
      channels: playerChannels(PLAYER, storage).slice(1),
      stamps: stampBook(),
      now: () => Date.parse(AT) + 1,
    });
    await sync.flush();
    sync.stop();

    expect([...useTravelPostStore.getState().marked]).toEqual(['town', 'forest-lake']);
    expect([...useWildlifeStore.getState().seen].sort()).toEqual(['chicken', 'duck']);
    expect(useTutorialStore.getState().progress.done).toEqual([5, 6]);
    // The stores wrote their own localStorage keys, as for a change made here.
    expect(JSON.parse(storage.items.get(travelPostStorageKey(SCOPE)) ?? '[]')).toEqual([
      'town',
      'forest-lake',
    ]);
    expect(JSON.parse(storage.items.get(wildlifeStorageKey(SCOPE)) ?? '[]')).toContain('chicken');
    expect(JSON.parse(storage.items.get(tutorialStorageKey(SCOPE)) ?? '[]')).toEqual([5, 6]);
    // The server lacked what this browser had: the unions go back, unknown ids dropped.
    const written = remote.writePrefs.mock.calls[0]?.[1] ?? [];
    expect(written.map((row) => [row.kind, row.data])).toEqual([
      ['tutorial', [5, 6]],
      ['travel_posts', ['town', 'forest-lake']],
      ['wildlife', ['duck', 'chicken']],
    ]);
  });

  it('leaves a store that holds another player alone', async () => {
    const storage = memoryStorage();
    useTravelPostStore.getState().enter(playerScope(CHAIN, GAME, `0x${'b'.repeat(40)}`), storage);
    const remote = server([{ kind: 'travel_posts', ...PLACE, data: ['town'], updatedAt: AT }]);
    const sync = startPrefsSync({
      backend: remote.backend,
      wallet: WALLET,
      channels: playerChannels(PLAYER, storage).slice(2, 3),
      stamps: stampBook(),
    });
    await sync.flush();
    sync.stop();
    expect(useTravelPostStore.getState().marked.size).toBe(0);
    expect(remote.readPrefs).not.toHaveBeenCalled();
  });
});

describe('settings channel', () => {
  it('takes newer settings of another device, but not the graphics quality', async () => {
    useSettingsStore.getState().setQuality('low');
    const remote = server([
      {
        kind: 'settings',
        chainId: 0,
        game: '',
        data: { master: 0.25, quality: 'high', subtitles: false },
        updatedAt: AT,
      },
    ]);
    const sync = startPrefsSync({
      backend: remote.backend,
      wallet: WALLET,
      channels: [settingsChannel(memoryStorage())],
      stamps: stampBook(),
    });
    await sync.flush();
    sync.stop();
    const settings = useSettingsStore.getState();
    expect(settings.master).toBe(0.25);
    expect(settings.subtitles).toBe(false);
    expect(settings.quality).toBe('low');
    useSettingsStore.getState().setSubtitles(true);
    useSettingsStore.getState().setQuality('medium');
  });

  it('stamps every change of a synced setting, and not of the device-only ones', () => {
    const stamps = stampBook();
    const stop = recordSettingsStamps(stamps, () => 1_234);
    useSettingsStore.getState().setQuality('high');
    expect(stamps.get(SETTINGS_STAMP)).toBe(0);
    useSettingsStore.getState().setMaster(0.5);
    expect(stamps.get(SETTINGS_STAMP)).toBe(1_234);
    stop();
    useSettingsStore.getState().setQuality('medium');
  });

  it('keys the stamps per kind, place, and wallet', () => {
    expect(SETTINGS_STAMP).toBe('settings:0:');
    expect(stampKey('wildlife', PLACE, WALLET.toUpperCase())).toBe(
      `wildlife:${CHAIN.toString()}:${PLACE.game}:${WALLET}`,
    );
  });
});
