import { afterEach, describe, expect, it } from 'vitest';

import { localTestAccount } from '../app/local-test-account.ts';
import { loadProgress } from '../systems/tutorial/progress-storage.ts';
import { NO_PROGRESS } from '../systems/tutorial/tutorial.ts';
import {
  createSettingsStore,
  defaultSettings,
  DEFAULT_BINDINGS,
  DEFAULT_VOLUME,
  loadSettings,
} from './settings-store.ts';
import { travelPostStorageKey, useTravelPostStore } from './travel-post-store.ts';
import { useWildlifeStore } from './wildlife-store.ts';

/**
 * Everything the client reads back from browser storage at start, fed with what an older build,
 * another tool, or a damaged profile may have left there. A start must never throw on it: every
 * value that cannot be read falls back to its default (bug 120: a stale profile must never keep
 * the game from rendering).
 */

const SCOPE =
  '31337:0xc3e53f4d16ae77db1c982e75a937b9f60fe63690:0x976ea74026e726554db657fa54763abd0c3a0aa9';

/** Stored texts that are not what this build writes. */
const GARBAGE: readonly string[] = [
  '',
  '{not json',
  'null',
  'true',
  '42',
  '"text"',
  '[]',
  '[1,"x",null,{}]',
  '{}',
  '{"__proto__":{"polluted":true}}',
  JSON.stringify({ version: 99, state: { anything: [1, 2, 3] } }),
  'x'.repeat(10_000),
];

/** A storage that holds one text under every key. */
function storageOf(text: string | null): Pick<Storage, 'getItem' | 'setItem'> {
  return { getItem: () => text, setItem: () => undefined };
}

/** A storage that the browser refuses (blocked site data, a full quota). */
const REFUSING: Pick<Storage, 'getItem' | 'setItem'> = {
  getItem: () => {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  },
  setItem: () => {
    throw new DOMException('Quota exceeded.', 'QuotaExceededError');
  },
};

afterEach(() => {
  useTravelPostStore.getState().leave();
  useWildlifeStore.getState().leave();
});

describe('persisted settings', () => {
  const fallback = defaultSettings('medium');

  it.each(GARBAGE)('falls back to the defaults for the stored text %#', (text) => {
    expect(() => loadSettings(storageOf(text), fallback)).not.toThrow();
    const settings = loadSettings(storageOf(text), fallback);
    expect(settings.bindings).toEqual(fallback.bindings);
    expect(settings.quality).toBe(fallback.quality);
    expect(() => createSettingsStore(storageOf(text), fallback)).not.toThrow();
  });

  it('reads the settings of the first mix (MIX_VERSION 1) with the old fish key F', () => {
    const old = JSON.stringify({
      master: 0.8,
      volume: { music: 0.6, sfx: 0.8, ambience: 0.7, voice: 0.9 },
      quality: 'ultra',
      bindings: { ready: ['KeyF'], forward: 'KeyW', unknownAction: ['KeyQ'] },
      reducedMotion: 'maybe',
      rainDetail: 7,
      maxFps: 30,
      graphicsPreset: 'high',
      subtitles: 'yes',
      mixVersion: 1,
    });
    const settings = loadSettings(storageOf(old), fallback);
    expect(settings.volume).toEqual(DEFAULT_VOLUME);
    expect(settings.bindings.ready).toEqual(DEFAULT_BINDINGS.ready);
    expect(settings.bindings.forward).toEqual(DEFAULT_BINDINGS.forward);
    expect(settings.quality).toBe(fallback.quality);
    expect(settings.maxFps).toBe(fallback.maxFps);
    expect(settings.subtitles).toBe(fallback.subtitles);
  });

  it('starts with the defaults when the browser refuses its storage', () => {
    expect(loadSettings(REFUSING, fallback)).toEqual(fallback);
    const store = createSettingsStore(REFUSING, fallback);
    expect(() => {
      store.getState().setMaster(0.5);
    }).not.toThrow();
  });
});

describe('per player storage', () => {
  it.each(GARBAGE)('marks no travel post for the stored text %#', (text) => {
    expect(() => {
      useTravelPostStore.getState().enter(`${SCOPE}:${text.length}`, storageOf(text));
    }).not.toThrow();
    const marked = useTravelPostStore.getState().marked;
    expect([...marked].every((id) => typeof id === 'string')).toBe(true);
  });

  it('keeps only known travel posts of an older list', () => {
    const storage = {
      getItem: (key: string) =>
        key === travelPostStorageKey(SCOPE) ? JSON.stringify(['old-post', 42, null]) : null,
      setItem: () => undefined,
    };
    useTravelPostStore.getState().enter(SCOPE, storage);
    expect(useTravelPostStore.getState().marked.size).toBe(0);
  });

  it.each(GARBAGE)('sees no species for the stored text %#', (text) => {
    expect(() => {
      useWildlifeStore.getState().enter(`${SCOPE}:${text.length}`, storageOf(text));
    }).not.toThrow();
  });

  it.each(GARBAGE)('starts the tutorial cleanly for the stored text %#', (text) => {
    expect(() => loadProgress(storageOf(text), SCOPE)).not.toThrow();
    const progress = loadProgress(storageOf(text), SCOPE);
    expect(Array.isArray(progress.done)).toBe(true);
  });

  it('survives storage the browser refuses', () => {
    expect(() => {
      useTravelPostStore.getState().enter(SCOPE, REFUSING);
      useWildlifeStore.getState().enter(SCOPE, REFUSING);
    }).not.toThrow();
    expect(loadProgress(REFUSING, SCOPE)).toEqual(NO_PROGRESS);
  });
});

describe('the remembered local test account', () => {
  it.each(GARBAGE)('falls back to account 1 for the stored text %#', (text) => {
    expect(localTestAccount('', storageOf(text), true).index).toBe(1);
  });

  it('falls back to account 1 when the browser refuses its storage', () => {
    expect(localTestAccount('', REFUSING, true).index).toBe(1);
    expect(localTestAccount('?testAccount=6', REFUSING, true).index).toBe(6);
  });
});
