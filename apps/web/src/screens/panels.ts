import type { LocationId } from '@deeppull/game-data';
import { SHEET_EXIT_MS } from '@deeppull/ui';
import { useEffect, useState } from 'react';

import { usePlayerStore, type GamePanel } from '../state/player-store.ts';
import { useAction } from '../systems/input/input.ts';

/**
 * The panels of the game board (ADR 0004): which ones a place offers, how one opens and closes,
 * and the props every panel sheet takes. One panel is open at a time; the player store holds it.
 */

/** The name of a panel: the title of its sheet, and the name and tooltip of its dock button. */
export const PANEL_LABEL: Readonly<Record<GamePanel, string>> = {
  fishing: 'Fishing',
  merchant: 'Merchant',
  workshop: 'Workshop',
  stall: 'Market stall',
  board: 'Notice board',
  museum: 'Museum',
  inventory: 'Inventory',
  journal: 'Journal',
  map: 'Map',
  settings: 'Settings',
  season: 'Season results',
};

/** The panels that travel with the player, in dock order. */
export const CARRIED_PANELS = [
  'map',
  'inventory',
  'journal',
  'settings',
] as const satisfies readonly GamePanel[];

/** Where the player is, as far as the panels are concerned. */
export interface Whereabouts {
  readonly location: LocationId;
  /** True while a trip is under way. */
  readonly onTheRoad: boolean;
  /** True once the season is over. */
  readonly ended: boolean;
  /**
   * Where the player actually stands (Town, a lake's area, or `road`), when known. The open world
   * lets a player walk away from the place the chain puts it at: fishing is offered only at that
   * lake itself, never in Town or on the road.
   */
  readonly standing?: LocationId | 'road' | undefined;
}

/**
 * The counters of the place the player is at, in dock order. After the season end the results
 * come first, and the museum still registers finds (the contract allows it).
 */
export function placePanels(where: Whereabouts): readonly GamePanel[] {
  if (where.ended) return ['season', 'museum'];
  if (where.onTheRoad) return [];
  if (where.location === 0) return ['merchant', 'workshop', 'stall', 'board', 'museum'];
  return where.standing === undefined || where.standing === where.location ? ['fishing'] : [];
}

/**
 * Every panel that can open where the player is. The map sets off on a trip, so it is closed on
 * the road and after the season end; containers can be opened on the road.
 */
export function availablePanels(where: Whereabouts): readonly GamePanel[] {
  const carried: readonly GamePanel[] =
    where.ended || where.onTheRoad ? ['inventory', 'journal', 'settings'] : CARRIED_PANELS;
  return [...placePanels(where), ...carried];
}

/** Closes the open panel: the world takes the screen again. */
export function closePanel(): void {
  usePlayerStore.setState({ panel: undefined });
}

/** Opens a panel, or closes it when it is the open one: the dock and its keys. */
export function togglePanel(panel: GamePanel): void {
  const store = usePlayerStore.getState();
  if (store.panel === panel) closePanel();
  else store.openPanel(panel);
}

const toggleMap = (): void => {
  togglePanel('map');
};
const toggleInventory = (): void => {
  togglePanel('inventory');
};
const toggleJournal = (): void => {
  togglePanel('journal');
};

/** The keys of the dock: M, Tab, and J by default, and Escape to close. Mount it once. */
export function usePanelShortcuts(): void {
  useAction('map', toggleMap);
  useAction('inventory', toggleInventory);
  useAction('journal', toggleJournal);
  useAction('close', closePanel);
}

/** What every panel sheet takes from the game board. */
export interface SheetPanelProps {
  /** Whether the sheet is open. A closing sheet stays mounted until it has slid out. */
  readonly open: boolean;
  readonly onClose: () => void;
}

/**
 * The panel to keep mounted: the open one, or the one that just closed until its sheet has slid
 * out. A panel replaced by another one leaves at once.
 */
export function useShownPanel(open: GamePanel | undefined): GamePanel | undefined {
  const [shown, setShown] = useState(open);
  if (open !== undefined && open !== shown) setShown(open);

  useEffect(() => {
    if (open !== undefined || shown === undefined) return;
    const timer = setTimeout(() => {
      setShown(undefined);
    }, SHEET_EXIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [open, shown]);

  return open ?? shown;
}
