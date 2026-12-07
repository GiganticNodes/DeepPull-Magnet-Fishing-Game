import { describe, expect, it } from 'vitest';

import {
  DEFAULT_BINDINGS,
  DEFAULT_MASTER,
  DEFAULT_VOLUME,
  INPUT_ACTIONS,
  MAX_FPS_SETTINGS,
  MAX_KEYS_PER_ACTION,
  MIX_VERSION,
  OLD_DEFAULT_VOLUME,
  SETTINGS_STORAGE_KEY,
  VEHICLE_FALLBACK_KEYS,
  createSettingsStore,
  defaultSettings,
  loadSettings,
  maxFpsOf,
  migratedVehicleKeys,
  parseSettings,
  saveSettings,
  type SettingsStorage,
} from './settings-store.ts';

/** A storage in memory that can be told to refuse reads or writes. */
function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  const flags = { refuseReads: false, refuseWrites: false };
  const storage: SettingsStorage = {
    getItem(key) {
      if (flags.refuseReads) throw new Error('SecurityError');
      return items.get(key) ?? null;
    },
    setItem(key, value) {
      if (flags.refuseWrites) throw new Error('QuotaExceededError');
      items.set(key, value);
    },
  };
  return { storage, items, flags };
}

const FIRST_VISIT = defaultSettings('medium');

describe('settings defaults', () => {
  it('bind WASD and arrows, E, Tab, M, J, and Escape', () => {
    expect(DEFAULT_BINDINGS.forward).toEqual(['KeyW', 'ArrowUp']);
    expect(DEFAULT_BINDINGS.left).toEqual(['KeyA', 'ArrowLeft']);
    expect(DEFAULT_BINDINGS.run).toEqual(['ShiftLeft', 'ShiftRight']);
    expect(DEFAULT_BINDINGS.interact).toEqual(['KeyE']);
    expect(DEFAULT_BINDINGS.inventory).toEqual(['Tab']);
    expect(DEFAULT_BINDINGS.map).toEqual(['KeyM']);
    expect(DEFAULT_BINDINGS.journal).toEqual(['KeyJ']);
    expect(DEFAULT_BINDINGS.close).toEqual(['Escape']);
    // Fishing has its own key (bug 87), and so do vehicles (F, as in GTA V): E stays for
    // characters, counters, doors, and travel posts.
    expect(DEFAULT_BINDINGS.ready).toEqual(['KeyT']);
    expect(DEFAULT_BINDINGS.vehicle).toEqual(['KeyF']);
    expect(INPUT_ACTIONS).toContain('vehicle');
    // No key means two things.
    const keys = INPUT_ACTIONS.flatMap((action) => DEFAULT_BINDINGS[action]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('start with the guessed quality and the system motion setting', () => {
    const { storage } = memoryStorage();
    const store = createSettingsStore(storage, defaultSettings('low'));
    expect(store.getState().quality).toBe('low');
    expect(store.getState().volume).toEqual(DEFAULT_VOLUME);
    expect(store.getState().reducedMotion).toBe('system');
  });
});

describe('parseSettings', () => {
  it('keeps every valid field and falls back field by field', () => {
    const parsed = parseSettings(
      {
        volume: { music: 0.2, sfx: 'loud', ambience: 4 },
        quality: 'ultra',
        bindings: { forward: ['KeyI'], back: 'KeyK', unknown: ['KeyZ'] },
        reducedMotion: 'on',
      },
      FIRST_VISIT,
    );
    // A volume stored before the voice channel existed takes the voice default.
    expect(parsed.volume).toEqual({
      music: 0.2,
      sfx: DEFAULT_VOLUME.sfx,
      ambience: 1,
      voice: DEFAULT_VOLUME.voice,
    });
    expect(parsed.subtitles).toBe(true);
    expect(parseSettings({ subtitles: false }, FIRST_VISIT).subtitles).toBe(false);
    expect(parseSettings({ subtitles: 'no' }, FIRST_VISIT).subtitles).toBe(true);
    expect(parsed.quality).toBe('medium');
    expect(parsed.bindings.forward).toEqual(['KeyI']);
    expect(parsed.bindings.back).toEqual(DEFAULT_BINDINGS.back);
    expect(parsed.bindings).not.toHaveProperty('unknown');
    expect(parsed.reducedMotion).toBe('on');
  });

  it('moves the volumes of the first mix still at their old defaults to the new mix', () => {
    // Stored before the master volume and the audio v2 mix: untouched volumes take the new
    // defaults, a volume the player moved stays.
    const old = parseSettings({ volume: { ...OLD_DEFAULT_VOLUME, music: 0.3 } }, FIRST_VISIT);
    expect(old.volume).toEqual({ ...DEFAULT_VOLUME, music: 0.3 });
    expect(old.master).toBe(DEFAULT_MASTER);
    // Stored under this mix: the same numbers are the player's choice.
    const current = parseSettings(
      { volume: OLD_DEFAULT_VOLUME, master: 0.5, mixVersion: MIX_VERSION },
      FIRST_VISIT,
    );
    expect(current.volume).toEqual(OLD_DEFAULT_VOLUME);
    expect(current.master).toBe(0.5);
    expect(parseSettings({ master: 7 }, FIRST_VISIT).master).toBe(1);
    expect(DEFAULT_VOLUME.sfx).toBeLessThan(DEFAULT_VOLUME.voice);
    expect(DEFAULT_VOLUME.ambience).toBeLessThan(DEFAULT_VOLUME.sfx);
  });

  it('gives run its default Shift keys when settings stored before run existed lack it', () => {
    const parsed = parseSettings({ bindings: { forward: ['KeyI'] } }, FIRST_VISIT);
    expect(parsed.bindings.run).toEqual(['ShiftLeft', 'ShiftRight']);
    expect(parsed.bindings.forward).toEqual(['KeyI']);
  });

  it('moves a fish key stored at the old default F to T, and keeps a chosen one', () => {
    expect(parseSettings({ bindings: { ready: ['KeyF'] } }, FIRST_VISIT).bindings.ready).toEqual([
      'KeyT',
    ]);
    expect(parseSettings({ bindings: { ready: ['KeyG'] } }, FIRST_VISIT).bindings.ready).toEqual([
      'KeyG',
    ]);
    expect(
      parseSettings({ bindings: { ready: ['KeyF', 'KeyH'] } }, FIRST_VISIT).bindings.ready,
    ).toEqual(['KeyF', 'KeyH']);
  });

  it('gives F to the vehicle action of bindings stored before it existed', () => {
    const parsed = parseSettings({ bindings: { interact: ['KeyE'], horn: ['KeyH'] } }, FIRST_VISIT);
    expect(parsed.bindings.vehicle).toEqual(['KeyF']);
    expect(parsed.bindings.interact).toEqual(['KeyE']);
    // The whole stored default set of the build before (E got in and out then).
    const older = Object.fromEntries(
      INPUT_ACTIONS.filter((action) => action !== 'vehicle').map((action) => [
        action,
        DEFAULT_BINDINGS[action],
      ]),
    );
    expect(parseSettings({ bindings: older }, FIRST_VISIT).bindings).toEqual(DEFAULT_BINDINGS);
  });

  it('keeps an older binding of F and gives the vehicle the first free fallback key', () => {
    const journal = parseSettings({ bindings: { journal: ['KeyF'] } }, FIRST_VISIT).bindings;
    expect(journal.journal).toEqual(['KeyF']);
    expect(journal.vehicle).toEqual(['KeyG']);
    // A fish key on F and K (chosen, not the old default) keeps F; G goes too.
    const both = parseSettings(
      { bindings: { ready: ['KeyF', 'KeyK'], map: ['KeyG'] } },
      FIRST_VISIT,
    ).bindings;
    expect(both.ready).toEqual(['KeyF', 'KeyK']);
    expect(both.vehicle).toEqual(['KeyV']);
    // The old default fish key F moves to T, which frees F for the vehicle.
    expect(parseSettings({ bindings: { ready: ['KeyF'] } }, FIRST_VISIT).bindings.vehicle).toEqual([
      'KeyF',
    ]);
    // No key means two things after the migration.
    for (const bindings of [journal, both]) {
      const keys = INPUT_ACTIONS.flatMap((action) => bindings[action]);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('leaves the vehicle without a key when F and every fallback key are taken', () => {
    const taken = ['KeyF', ...VEHICLE_FALLBACK_KEYS];
    expect(migratedVehicleKeys([taken])).toEqual([]);
    expect(migratedVehicleKeys([['KeyE'], ['KeyF']])).toEqual(['KeyG']);
    expect(migratedVehicleKeys([])).toEqual(['KeyF']);
  });

  it('keeps a stored vehicle binding, also one the player left empty', () => {
    expect(
      parseSettings({ bindings: { vehicle: ['KeyB'] } }, FIRST_VISIT).bindings.vehicle,
    ).toEqual(['KeyB']);
    expect(parseSettings({ bindings: { vehicle: [] } }, FIRST_VISIT).bindings.vehicle).toEqual([]);
  });

  it('gives the fallback for anything that is not an object', () => {
    for (const raw of [null, 3, 'settings', [1, 2], undefined]) {
      expect(parseSettings(raw, FIRST_VISIT)).toBe(FIRST_VISIT);
    }
  });

  it('drops repeated keys and keeps at most four per action', () => {
    const parsed = parseSettings(
      { bindings: { map: ['KeyM', 'KeyM', 'KeyN', '', 7, 'KeyB', 'KeyV', 'KeyC'] } },
      FIRST_VISIT,
    );
    expect(parsed.bindings.map).toEqual(['KeyM', 'KeyN', 'KeyB', 'KeyV']);
    expect(parsed.bindings.map.length).toBeLessThanOrEqual(MAX_KEYS_PER_ACTION);
  });
});

describe('settings persistence', () => {
  it('writes one versioned key after a change and reads it back on the next visit', () => {
    const { storage, items } = memoryStorage();
    const store = createSettingsStore(storage, FIRST_VISIT);
    store.getState().setVolume('music', 0.25);
    store.getState().setMaster(0.6);
    store.getState().setQuality('high');
    expect([...items.keys()]).toEqual([SETTINGS_STORAGE_KEY]);
    expect(SETTINGS_STORAGE_KEY).toMatch(/:v\d+$/);

    const next = createSettingsStore(storage, defaultSettings('low'));
    expect(next.getState().volume.music).toBe(0.25);
    expect(next.getState().master).toBe(0.6);
    // Written under this mix, so the old default numbers would stay the player's own.
    expect(JSON.parse(items.get(SETTINGS_STORAGE_KEY) ?? '{}')).toMatchObject({
      mixVersion: MIX_VERSION,
    });
    expect(next.getState().quality).toBe('high');
  });

  it('ignores stored text that is not JSON', () => {
    const { storage } = memoryStorage({ [SETTINGS_STORAGE_KEY]: '{not json' });
    expect(loadSettings(storage, FIRST_VISIT)).toBe(FIRST_VISIT);
  });

  it('keeps playing when the browser refuses the storage', () => {
    const { storage, flags } = memoryStorage();
    flags.refuseReads = true;
    flags.refuseWrites = true;
    expect(loadSettings(storage, FIRST_VISIT)).toBe(FIRST_VISIT);
    expect(saveSettings(storage, FIRST_VISIT)).toBe(false);
    const store = createSettingsStore(storage, FIRST_VISIT);
    expect(() => {
      store.getState().setVolume('sfx', 0.1);
    }).not.toThrow();
    expect(store.getState().volume.sfx).toBe(0.1);
    expect(loadSettings(undefined, FIRST_VISIT)).toBe(FIRST_VISIT);
    expect(saveSettings(undefined, FIRST_VISIT)).toBe(false);
  });
});

describe('settings actions', () => {
  it('clamp volumes to 0 to 1', () => {
    const store = createSettingsStore(memoryStorage().storage, FIRST_VISIT);
    store.getState().setVolume('ambience', 3);
    expect(store.getState().volume.ambience).toBe(1);
    store.getState().setVolume('ambience', -1);
    expect(store.getState().volume.ambience).toBe(0);
    store.getState().setVolume('ambience', Number.NaN);
    expect(store.getState().volume.ambience).toBe(0);
  });

  it('move a key to the action it was bound to last', () => {
    const store = createSettingsStore(memoryStorage().storage, FIRST_VISIT);
    store.getState().bind('interact', ['KeyM', 'KeyF']);
    expect(store.getState().bindings.interact).toEqual(['KeyM', 'KeyF']);
    expect(store.getState().bindings.map).toEqual([]);
    // F leaves the vehicle action too: the settings then show "None" for it.
    expect(store.getState().bindings.vehicle).toEqual([]);
    store.getState().resetBindings();
    expect(store.getState().bindings).toEqual(DEFAULT_BINDINGS);
  });

  it('override the system motion setting', () => {
    const store = createSettingsStore(memoryStorage().storage, FIRST_VISIT);
    store.getState().setReducedMotion('off');
    expect(store.getState().reducedMotion).toBe('off');
  });
});

describe('the rain detail', () => {
  it('starts full and keeps a stored choice, ignoring anything else', () => {
    expect(FIRST_VISIT.rainDetail).toBe('full');
    expect(parseSettings({ rainDetail: 'reduced' }, FIRST_VISIT).rainDetail).toBe('reduced');
    expect(parseSettings({ rainDetail: 'none' }, FIRST_VISIT).rainDetail).toBe('full');
  });

  it('is saved when the player changes it', () => {
    const { storage, items } = memoryStorage();
    const store = createSettingsStore(storage, FIRST_VISIT);
    store.getState().setRainDetail('reduced');
    expect(store.getState().rainDetail).toBe('reduced');
    const saved: unknown = JSON.parse(items.get(SETTINGS_STORAGE_KEY) ?? '{}');
    expect(saved).toMatchObject({ rainDetail: 'reduced' });
  });
});

describe('the frame rate cap', () => {
  it('starts at 60 and keeps a stored choice, ignoring anything else', () => {
    expect(FIRST_VISIT.maxFps).toBe('60');
    expect(parseSettings({ maxFps: '30' }, FIRST_VISIT).maxFps).toBe('30');
    expect(parseSettings({ maxFps: 'unlimited' }, FIRST_VISIT).maxFps).toBe('unlimited');
    expect(parseSettings({ maxFps: 144 }, FIRST_VISIT).maxFps).toBe('60');
    expect(parseSettings({ maxFps: '120' }, FIRST_VISIT).maxFps).toBe('60');
  });

  it('gives the cap in frames a second, null for unlimited', () => {
    expect(MAX_FPS_SETTINGS.map(maxFpsOf)).toEqual([30, 60, null]);
  });

  it('is saved when the player changes it', () => {
    const { storage, items } = memoryStorage();
    const store = createSettingsStore(storage, FIRST_VISIT);
    store.getState().setMaxFps('unlimited');
    expect(store.getState().maxFps).toBe('unlimited');
    const saved: unknown = JSON.parse(items.get(SETTINGS_STORAGE_KEY) ?? '{}');
    expect(saved).toMatchObject({ maxFps: 'unlimited' });
  });
});
