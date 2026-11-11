import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { usePlayerStore } from '../../state/player-store.ts';
import { triggerAction } from './input.ts';
import { applyShortcut, shortcutPanel, useGameShortcuts } from './shortcuts.ts';

afterEach(() => {
  cleanup();
  usePlayerStore.getState().leave();
});

describe('shortcutPanel', () => {
  it('opens the panel of the key, and closes it when it is open already', () => {
    expect(shortcutPanel(undefined, 'inventory')).toBe('inventory');
    expect(shortcutPanel('merchant', 'map')).toBe('map');
    expect(shortcutPanel('map', 'map')).toBeUndefined();
    expect(shortcutPanel('inventory', 'journal')).toBe('journal');
  });

  it('closes whatever is open with the close key', () => {
    expect(shortcutPanel('settings', 'close')).toBeUndefined();
    expect(shortcutPanel(undefined, 'close')).toBeUndefined();
  });
});

describe('game shortcuts', () => {
  it('open and close the panels in the player store', () => {
    applyShortcut('journal');
    expect(usePlayerStore.getState().panel).toBe('journal');
    applyShortcut('journal');
    expect(usePlayerStore.getState().panel).toBeUndefined();
  });

  it('answer the keyboard, the gamepad, and the touch buttons while mounted', () => {
    const { unmount } = renderHook(() => {
      useGameShortcuts();
    });
    triggerAction('inventory');
    expect(usePlayerStore.getState().panel).toBe('inventory');
    triggerAction('map');
    expect(usePlayerStore.getState().panel).toBe('map');
    triggerAction('close');
    expect(usePlayerStore.getState().panel).toBeUndefined();

    unmount();
    triggerAction('map');
    expect(usePlayerStore.getState().panel).toBeUndefined();
  });
});
