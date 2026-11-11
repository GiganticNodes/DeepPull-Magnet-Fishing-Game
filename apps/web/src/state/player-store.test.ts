import { beforeEach, describe, expect, it } from 'vitest';

import { playerScope, usePlayerStore, type DecryptedCatch } from './player-store.ts';

const GAME = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const lastCatch: DecryptedCatch = { recordId: 3n, result: 1, code: 1, grams: 50, value: 2n };

beforeEach(() => {
  usePlayerStore.getState().leave();
});

describe('player store', () => {
  it('starts on the map with nothing decrypted', () => {
    const state = usePlayerStore.getState();
    expect(state.scope).toBeUndefined();
    expect(state.panel).toBe('map');
    expect(state.lastCatch).toBeUndefined();
  });

  it('keeps what one player decrypted while that player stays', () => {
    const store = usePlayerStore.getState();
    store.enter(playerScope(31_337, GAME, ALICE));
    store.openPanel('fishing');
    store.rememberCatch(lastCatch);
    store.enter(playerScope(31_337, GAME, ALICE.toLowerCase()));
    expect(usePlayerStore.getState().lastCatch).toEqual(lastCatch);
    expect(usePlayerStore.getState().panel).toBe('fishing');
  });

  it('drops everything when the wallet, the chain, or the season changes', () => {
    const others = [
      playerScope(31_337, GAME, BOB),
      playerScope(11_155_111, GAME, ALICE),
      playerScope(31_337, '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512', ALICE),
    ];
    for (const other of others) {
      const store = usePlayerStore.getState();
      store.enter(playerScope(31_337, GAME, ALICE));
      store.openPanel('workshop');
      store.rememberCatch(lastCatch);
      store.enter(other);
      expect(usePlayerStore.getState().lastCatch, other).toBeUndefined();
      expect(usePlayerStore.getState().panel, other).toBe('map');
      expect(usePlayerStore.getState().scope).toBe(other);
    }
  });

  it('drops everything when the wallet disconnects', () => {
    const store = usePlayerStore.getState();
    store.enter(playerScope(31_337, GAME, ALICE));
    store.rememberCatch(lastCatch);
    store.leave();
    expect(usePlayerStore.getState().scope).toBeUndefined();
    expect(usePlayerStore.getState().lastCatch).toBeUndefined();
  });
});
