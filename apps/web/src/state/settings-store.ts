import { create } from 'zustand';

import { guessQuality, isQuality, readDeviceHints, type Quality } from '../systems/quality.ts';

/**
 * The player's settings: the master volume and the volume per channel, graphics quality, key bindings, and reduced
 * motion. They are conveniences of this browser and hold nothing confidential, so they are kept
 * in `localStorage` under one versioned key (open world plan ruling 7). Every read and write is
 * guarded: a private window, blocked storage, or a full quota leaves the defaults in place and
 * the game playable.
 */

/** The storage key. A change of shape gets a new version, and old values are dropped. */
export const SETTINGS_STORAGE_KEY = 'deeppull:settings:v1';

/** `voice`: the characters' spoken lines and barks (PRD 14, ADR 0013). */
export type VolumeChannel = 'music' | 'sfx' | 'ambience' | 'voice';
export const VOLUME_CHANNELS = [
  'music',
  'sfx',
  'ambience',
  'voice',
] as const satisfies readonly VolumeChannel[];

/** What a key can do. Task 7's input system resolves keys to these actions. */
export type InputAction =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'run'
  | 'interact'
  | 'vehicle'
  | 'inventory'
  | 'map'
  | 'journal'
  | 'close'
  | 'debug'
  | 'ready'
  | 'throw'
  | 'magnet'
  | 'horn'
  | 'recover';

export const INPUT_ACTIONS = [
  'forward',
  'back',
  'left',
  'right',
  'run',
  'interact',
  'vehicle',
  'inventory',
  'map',
  'journal',
  'close',
  'debug',
  'ready',
  'throw',
  'magnet',
  'horn',
  'recover',
] as const satisfies readonly InputAction[];

/** Keys per action, as `KeyboardEvent.code` values: physical keys, whatever the layout. */
export type Bindings = Readonly<Record<InputAction, readonly string[]>>;

/**
 * PRD 13.7: WASD or arrows to drive and walk, Shift held to run on foot, E to interact, F to get
 * in and out of a vehicle, Tab for the inventory, M for the map. F3 shows the debug overlay of
 * ADR 0003.
 */
export const DEFAULT_BINDINGS: Bindings = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  run: ['ShiftLeft', 'ShiftRight'],
  // E talks to characters and uses counters, doors, and travel posts; F gets in and out of the
  // vehicle, as in GTA V, so a car parked beside a character never takes the E press.
  interact: ['KeyE'],
  vehicle: ['KeyF'],
  inventory: ['Tab'],
  map: ['KeyM'],
  journal: ['KeyJ'],
  close: ['Escape'],
  debug: ['F3'],
  // Fishing in the world: T takes out the magnet at a lake's shore (and puts it away), a press
  // of Space (or the left mouse button over the world) throws, Q changes the magnet. E stays for
  // doors, counters, characters, and travel posts.
  ready: ['KeyT'],
  throw: ['Space'],
  magnet: ['KeyQ'],
  // H sounds the horn at the wheel. A stored set of keys from before it existed gets it too.
  horn: ['KeyH'],
  // R recovers a vehicle that is stuck, in deep water, or on its side, while that is offered.
  recover: ['KeyR'],
};

/** Keys one action may hold at most. */
export const MAX_KEYS_PER_ACTION = 4;

/** `system` follows the operating system setting; `on` and `off` override it. */
export type ReducedMotionSetting = 'system' | 'on' | 'off';
const REDUCED_MOTION_SETTINGS: readonly ReducedMotionSetting[] = ['system', 'on', 'off'];

/** How much rain the world draws: `reduced` keeps fewer streaks and splashes on any preset. */
export type RainDetail = 'full' | 'reduced';
export const RAIN_DETAILS = ['full', 'reduced'] as const satisfies readonly RainDetail[];

/**
 * The most frames a second the world draws. `60` (the default) keeps a 120, 144, or 240 Hz
 * screen from drawing more frames than the game needs, `30` saves more power, `unlimited` draws
 * every refresh of the screen.
 */
export type MaxFpsSetting = '30' | '60' | 'unlimited';
export const MAX_FPS_SETTINGS = [
  '30',
  '60',
  'unlimited',
] as const satisfies readonly MaxFpsSetting[];

/** The cap of a setting in frames a second, null for unlimited. */
export function maxFpsOf(setting: MaxFpsSetting): number | null {
  return setting === 'unlimited' ? null : Number(setting);
}

export interface Settings {
  /** The volume of everything, 0 to 1, over the channels. */
  readonly master: number;
  /** Volume per channel, 0 to 1. */
  readonly volume: Readonly<Record<VolumeChannel, number>>;
  /** The preset the player chose. The world may render below it when frames drop. */
  readonly quality: Quality;
  readonly bindings: Bindings;
  readonly reducedMotion: ReducedMotionSetting;
  readonly rainDetail: RainDetail;
  readonly maxFps: MaxFpsSetting;
  /**
   * Whether small talk that is spoken also shows as text. Lines without a recording and lines
   * the player must read (the tutorial) always show.
   */
  readonly subtitles: boolean;
}

/**
 * The channel volumes of a first visit (audio v2): the world quieter and balanced, effects and
 * ambience well under the characters' voices. The mixer trims each channel further
 * (`systems/audio/audio-mix.ts`).
 */
export const DEFAULT_VOLUME: Settings['volume'] = {
  music: 0.5,
  sfx: 0.7,
  ambience: 0.5,
  voice: 0.9,
};

/** The master volume of a first visit. */
export const DEFAULT_MASTER = 0.8;

/**
 * The version of the mix the stored volumes were set under. Stored settings of an older mix
 * keep every volume the player moved; a volume still at the old default takes the new one.
 */
export const MIX_VERSION = 2;
/** The channel defaults of the first mix (before audio v2). */
export const OLD_DEFAULT_VOLUME: Settings['volume'] = {
  music: 0.6,
  sfx: 0.8,
  ambience: 0.7,
  voice: 0.9,
};

/** The settings of a first visit, with the quality guessed from the device. */
export function defaultSettings(quality: Quality): Settings {
  return {
    master: DEFAULT_MASTER,
    volume: DEFAULT_VOLUME,
    quality,
    bindings: DEFAULT_BINDINGS,
    reducedMotion: 'system',
    rainDetail: 'full',
    maxFps: '60',
    subtitles: true,
  };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampVolume(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

/**
 * A stored channel volume as this build reads it: from an older mix, a volume the player never
 * moved from the old default takes the new default (`MIX_VERSION`).
 */
function storedVolume(
  channel: VolumeChannel,
  value: unknown,
  oldMix: boolean,
  fallback: Settings['volume'],
): number {
  if (oldMix && value === OLD_DEFAULT_VOLUME[channel]) return fallback[channel];
  return clampVolume(value, fallback[channel]);
}

/** Key codes as a short list without repeats; anything else gives undefined. */
function keyList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const keys = value.filter(
    (key): key is string => typeof key === 'string' && key.length > 0 && key.length <= 32,
  );
  return [...new Set(keys)].slice(0, MAX_KEYS_PER_ACTION);
}

/** The fish key's default of older builds: a stored value equal to it takes the new default. */
const OLD_READY_DEFAULT = 'KeyF';

/**
 * The stored keys of an action as this build reads them. The fish key moved from F to T (bug 87):
 * a stored fish key that is still the old default goes back to the new default, so a player who
 * never rebound it gets T like everyone else.
 */
function storedKeys(
  action: InputAction,
  keys: readonly string[] | undefined,
): readonly string[] | undefined {
  if (action === 'ready' && keys?.length === 1 && keys[0] === OLD_READY_DEFAULT) return undefined;
  return keys;
}

/**
 * Keys the vehicle action may take, after its default, when stored settings from before it
 * existed (when E also got in and out) already use its default key for something else.
 */
export const VEHICLE_FALLBACK_KEYS: readonly string[] = ['KeyG', 'KeyV', 'KeyC', 'KeyX'];

/**
 * The vehicle keys for stored bindings from before the vehicle action: its default (F), or else
 * the first fallback key no other action holds, so the player's own keys stay as they are and
 * one key never means two things. Empty when all are taken; the controls settings then show
 * "None" for it.
 *
 * @param others The keys of every other action, as read from the stored settings.
 * @param preferred The vehicle action's default keys.
 */
export function migratedVehicleKeys(
  others: Iterable<readonly string[]>,
  preferred: readonly string[] = DEFAULT_BINDINGS.vehicle,
): readonly string[] {
  const taken = new Set<string>();
  for (const keys of others) for (const key of keys) taken.add(key);
  const free = [...preferred, ...VEHICLE_FALLBACK_KEYS].find((key) => !taken.has(key));
  return free === undefined ? [] : [free];
}

/**
 * Settings from stored JSON, checked field by field. A field that is missing or malformed
 * keeps its value from `fallback`, so a stored value from an older build never breaks a load.
 */
export function parseSettings(raw: unknown, fallback: Settings): Settings {
  if (!isRecord(raw)) return fallback;
  const volume = isRecord(raw.volume) ? raw.volume : {};
  const bindings = isRecord(raw.bindings) ? raw.bindings : {};
  const reducedMotion = REDUCED_MOTION_SETTINGS.find((setting) => setting === raw.reducedMotion);
  const rainDetail = RAIN_DETAILS.find((detail) => detail === raw.rainDetail);
  const maxFps = MAX_FPS_SETTINGS.find((setting) => setting === raw.maxFps);
  const oldMix = raw.mixVersion !== MIX_VERSION;
  return {
    master: clampVolume(raw.master, fallback.master),
    volume: {
      music: storedVolume('music', volume.music, oldMix, fallback.volume),
      sfx: storedVolume('sfx', volume.sfx, oldMix, fallback.volume),
      ambience: storedVolume('ambience', volume.ambience, oldMix, fallback.volume),
      voice: storedVolume('voice', volume.voice, oldMix, fallback.volume),
    },
    quality: isQuality(raw.quality) ? raw.quality : fallback.quality,
    bindings: parseBindings(bindings, fallback.bindings),
    reducedMotion: reducedMotion ?? fallback.reducedMotion,
    rainDetail: rainDetail ?? fallback.rainDetail,
    maxFps: maxFps ?? fallback.maxFps,
    subtitles: typeof raw.subtitles === 'boolean' ? raw.subtitles : fallback.subtitles,
  };
}

/**
 * Stored bindings as this build reads them. An action missing from them takes its default,
 * except the vehicle action of bindings stored before it existed: it takes its default only
 * where the player's own keys leave it free (`migratedVehicleKeys`).
 */
function parseBindings(stored: Readonly<Record<string, unknown>>, fallback: Bindings): Bindings {
  const keysOf = (action: InputAction): readonly string[] =>
    storedKeys(action, keyList(stored[action])) ?? fallback[action];
  const bindings = Object.fromEntries(
    INPUT_ACTIONS.map((action) => [action, keysOf(action)]),
  ) as Record<InputAction, readonly string[]>;
  const fromOlderBuild = Object.keys(stored).length > 0 && keyList(stored.vehicle) === undefined;
  if (fromOlderBuild) {
    bindings.vehicle = migratedVehicleKeys(
      INPUT_ACTIONS.filter((action) => action !== 'vehicle').map((action) => bindings[action]),
      fallback.vehicle,
    );
  }
  return bindings;
}

/**
 * The settings that "Sync across devices" carries (docs/adr/0024-hybrid-supabase.md): the
 * player's choices. Graphics quality and the frame cap stay with the device, since a phone and a
 * desktop need different ones.
 */
export type SyncedSettings = Pick<
  Settings,
  'master' | 'volume' | 'bindings' | 'reducedMotion' | 'rainDetail' | 'subtitles'
>;

/** The synced part of the settings. */
export function syncedSettingsOf(settings: Settings): SyncedSettings {
  return {
    master: settings.master,
    volume: settings.volume,
    bindings: settings.bindings,
    reducedMotion: settings.reducedMotion,
    rainDetail: settings.rainDetail,
    subtitles: settings.subtitles,
  };
}

/**
 * Synced settings from another device's JSON, checked like stored settings: a field that is
 * missing or malformed keeps its value from `current`.
 */
export function parseSyncedSettings(raw: unknown, current: Settings): SyncedSettings {
  return syncedSettingsOf(parseSettings(raw, current));
}

/** The synced settings as JSON, in the stored shape. */
export function serializeSyncedSettings(settings: SyncedSettings): unknown {
  return { ...settings, mixVersion: MIX_VERSION };
}

/** True when this browser has stored settings, that is the player changed one here. */
export function hasStoredSettings(storage: SettingsStorage | undefined): boolean {
  if (storage === undefined) return false;
  try {
    return storage.getItem(SETTINGS_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

/** The part of `Storage` the settings use. */
export type SettingsStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Reads the stored settings. Anything unreadable gives `fallback`. */
export function loadSettings(storage: SettingsStorage | undefined, fallback: Settings): Settings {
  if (storage === undefined) return fallback;
  try {
    const stored = storage.getItem(SETTINGS_STORAGE_KEY);
    return stored === null ? fallback : parseSettings(JSON.parse(stored), fallback);
  } catch {
    return fallback;
  }
}

/** Writes the settings. Returns false when the browser refused. */
export function saveSettings(storage: SettingsStorage | undefined, settings: Settings): boolean {
  if (storage === undefined) return false;
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ ...settings, mixVersion: MIX_VERSION }));
    return true;
  } catch {
    return false;
  }
}

/** `localStorage`, when this browser lets the page use it. */
export function browserStorage(): SettingsStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

export interface SettingsState extends Settings {
  /** Sets the master volume, clamped to 0 to 1. */
  readonly setMaster: (value: number) => void;
  /** Sets the volume of a channel, clamped to 0 to 1. */
  readonly setVolume: (channel: VolumeChannel, value: number) => void;
  readonly setQuality: (quality: Quality) => void;
  /**
   * Binds keys to an action. The keys leave every other action, so that one key never means
   * two things. At most `MAX_KEYS_PER_ACTION` keys are kept.
   */
  readonly bind: (action: InputAction, keys: readonly string[]) => void;
  readonly resetBindings: () => void;
  readonly setReducedMotion: (setting: ReducedMotionSetting) => void;
  readonly setRainDetail: (detail: RainDetail) => void;
  readonly setMaxFps: (setting: MaxFpsSetting) => void;
  readonly setSubtitles: (on: boolean) => void;
}

function settingsOf(state: SettingsState): Settings {
  return {
    master: state.master,
    volume: state.volume,
    quality: state.quality,
    bindings: state.bindings,
    reducedMotion: state.reducedMotion,
    rainDetail: state.rainDetail,
    maxFps: state.maxFps,
    subtitles: state.subtitles,
  };
}

/**
 * A settings store over a storage. The store reads the storage once when it is created and
 * writes it after every change.
 *
 * @param storage Where settings live: `browserStorage()` in the app, a fake in tests.
 * @param fallback The settings of a first visit.
 */
export function createSettingsStore(storage: SettingsStorage | undefined, fallback: Settings) {
  const store = create<SettingsState>()((set, get) => ({
    ...loadSettings(storage, fallback),
    setMaster(value) {
      set({ master: clampVolume(value, get().master) });
    },
    setVolume(channel, value) {
      set({ volume: { ...get().volume, [channel]: clampVolume(value, get().volume[channel]) } });
    },
    setQuality(quality) {
      set({ quality });
    },
    bind(action, keys) {
      const chosen = keyList(keys) ?? [];
      const bindings = Object.fromEntries(
        INPUT_ACTIONS.map((other) => [
          other,
          other === action ? chosen : get().bindings[other].filter((key) => !chosen.includes(key)),
        ]),
      ) as Record<InputAction, readonly string[]>;
      set({ bindings });
    },
    resetBindings() {
      set({ bindings: DEFAULT_BINDINGS });
    },
    setReducedMotion(reducedMotion) {
      set({ reducedMotion });
    },
    setRainDetail(rainDetail) {
      set({ rainDetail });
    },
    setMaxFps(maxFps) {
      set({ maxFps });
    },
    setSubtitles(subtitles) {
      set({ subtitles });
    },
  }));
  store.subscribe((state) => {
    saveSettings(storage, settingsOf(state));
  });
  return store;
}

/** The settings of this browser. */
export const useSettingsStore = createSettingsStore(
  browserStorage(),
  defaultSettings(guessQuality(readDeviceHints())),
);

/** The frame rate cap the player chose, in frames a second; null for unlimited. */
export function useMaxFps(): number | null {
  return useSettingsStore((state) => maxFpsOf(state.maxFps));
}
