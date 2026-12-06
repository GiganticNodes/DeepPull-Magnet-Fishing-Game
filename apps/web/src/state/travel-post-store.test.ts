import { afterEach, describe, expect, it } from 'vitest';

import { playerScope } from './player-store.ts';
import {
  parseMarked,
  serializeMarked,
  travelPostStorageKey,
  useTravelPostStore,
  type TravelPostStorage,
} from './travel-post-store.ts';

const GAME = '0x00000000000000000000000000000000000000aa';
const ALICE = '0x00000000000000000000000000000000000A11CE';
const BOB = '0x0000000000000000000000000000000000000B0B';

function memoryStorage(): TravelPostStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

afterEach(() => {
  useTravelPostStore.getState().leave();
});

describe('travel post marks', () => {
  it('reads stored ids and drops anything else', () => {
    expect([...parseMarked(['town', 'nowhere', 7, 'fuel-stop'])]).toEqual(['town', 'fuel-stop']);
    expect(parseMarked({ town: true }).size).toBe(0);
    expect(serializeMarked(new Set(['fuel-stop', 'town']))).toEqual(['town', 'fuel-stop']);
  });

  it('keeps the marks per wallet, season instance, and chain', () => {
    const storage = memoryStorage();
    const alice = playerScope(31_337, GAME, ALICE);
    const store = useTravelPostStore.getState();
    store.enter(alice, storage);
    expect(useTravelPostStore.getState().mark('village-pond')).toBe(true);
    expect(useTravelPostStore.getState().mark('village-pond')).toBe(false);
    expect(storage.items.get(travelPostStorageKey(alice))).toBe('["village-pond"]');

    // Another wallet starts with nothing; the same wallet on another chain too.
    useTravelPostStore.getState().enter(playerScope(31_337, GAME, BOB), storage);
    expect(useTravelPostStore.getState().marked.size).toBe(0);
    useTravelPostStore.getState().enter(playerScope(11_155_111, GAME, ALICE), storage);
    expect(useTravelPostStore.getState().marked.size).toBe(0);

    // Coming back restores the marks, whatever the case of the address.
    useTravelPostStore.getState().enter(playerScope(31_337, GAME, ALICE.toLowerCase()), storage);
    expect([...useTravelPostStore.getState().marked]).toEqual(['village-pond']);
  });

  it('marks nothing without a player, and survives a storage that refuses', () => {
    expect(useTravelPostStore.getState().mark('town')).toBe(false);
    const refusing: TravelPostStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    useTravelPostStore.getState().enter(playerScope(31_337, GAME, ALICE), refusing);
    expect(useTravelPostStore.getState().mark('town')).toBe(true);
    expect(useTravelPostStore.getState().marked.has('town')).toBe(true);
  });
});
