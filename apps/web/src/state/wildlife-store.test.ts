import { beforeEach, describe, expect, it } from 'vitest';

import { WILDLIFE_SPECIES, wildlifeStorageKey } from '../knowledge/wildlife.ts';
import { useWildlifeStore, type WildlifeStorage } from './wildlife-store.ts';

function memoryStorage(): WildlifeStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

describe('the wildlife store', () => {
  beforeEach(() => {
    useWildlifeStore.getState().leave();
  });

  it('marks nothing before a player entered', () => {
    expect(useWildlifeStore.getState().see('duck')).toBe(false);
    expect(useWildlifeStore.getState().seen.size).toBe(0);
  });

  it('marks a species once and keeps it for the player', () => {
    const storage = memoryStorage();
    useWildlifeStore.getState().enter('a', storage);
    expect(useWildlifeStore.getState().see('duck')).toBe(true);
    expect(useWildlifeStore.getState().see('duck')).toBe(false);
    expect(storage.items.get(wildlifeStorageKey('a'))).toBe('["duck"]');

    useWildlifeStore.getState().leave();
    useWildlifeStore.getState().enter('a', storage);
    expect([...useWildlifeStore.getState().seen]).toEqual(['duck']);
  });

  it('keeps the sightings of each player apart', () => {
    const storage = memoryStorage();
    useWildlifeStore.getState().enter('a', storage);
    useWildlifeStore.getState().see('cat');
    useWildlifeStore.getState().enter('b', storage);
    expect(useWildlifeStore.getState().seen.size).toBe(0);
  });

  it('survives storage that throws', () => {
    const broken: WildlifeStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    useWildlifeStore.getState().enter('c', broken);
    expect(useWildlifeStore.getState().see('eagle')).toBe(true);
    expect(useWildlifeStore.getState().seen.has('eagle')).toBe(true);
  });

  it('can see every species', () => {
    useWildlifeStore.getState().enter('d', memoryStorage());
    for (const species of WILDLIFE_SPECIES) useWildlifeStore.getState().see(species);
    expect(useWildlifeStore.getState().seen.size).toBe(WILDLIFE_SPECIES.length);
  });
});
