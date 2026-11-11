import { useEffect } from 'react';

import { usePlayerStore, type GamePanel } from '../../state/player-store.ts';
import { onAction, type DiscreteAction } from './input.ts';

/**
 * The keys that open panels from anywhere (PRD 13.7): Tab the inventory, M the map, J the
 * journal, and the close key closes whatever is open. A key of an open panel closes it again.
 * Gamepad buttons and the touch buttons fire the same actions.
 */

/** The actions that open or close a panel, and the panel each one opens. */
export const SHORTCUT_PANELS = {
  inventory: 'inventory',
  map: 'map',
  journal: 'journal',
} as const satisfies Partial<Record<DiscreteAction, GamePanel>>;

export type ShortcutAction = keyof typeof SHORTCUT_PANELS | 'close';

export const SHORTCUT_ACTIONS: readonly ShortcutAction[] = ['inventory', 'map', 'journal', 'close'];

/**
 * The panel that is open after a shortcut: the panel of the action, or nothing when that panel
 * was open already or the action closes.
 */
export function shortcutPanel(
  current: GamePanel | undefined,
  action: ShortcutAction,
): GamePanel | undefined {
  if (action === 'close') return undefined;
  const panel = SHORTCUT_PANELS[action];
  return current === panel ? undefined : panel;
}

/** Applies a shortcut to the player store. Exported for tests. */
export function applyShortcut(action: ShortcutAction): void {
  const { panel, openPanel } = usePlayerStore.getState();
  const next = shortcutPanel(panel, action);
  if (next === panel) return;
  if (next === undefined) usePlayerStore.setState({ panel: undefined });
  else openPanel(next);
}

/** Opens and closes the panels with their keys while the game board is shown. Mount it once. */
export function useGameShortcuts(): void {
  useEffect(() => {
    const stops = SHORTCUT_ACTIONS.map((action) =>
      onAction(action, () => {
        applyShortcut(action);
      }),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, []);
}
