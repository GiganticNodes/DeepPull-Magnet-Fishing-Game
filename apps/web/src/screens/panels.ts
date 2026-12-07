import type { LocationId } from '@deeppull/game-data';
import { SHEET_EXIT_MS } from '@deeppull/ui';
import { useEffect, useLayoutEffect, useState } from 'react';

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
 * Every panel that can open where the player is. What the player carries opens everywhere: the
 * map too, on the road and after the season end, where it shows the region and the waypoint
 * while its trips wait (`mapTripsClosed`). Containers can be opened on the road.
 */
export function availablePanels(where: Whereabouts): readonly GamePanel[] {
  return [...placePanels(where), ...CARRIED_PANELS];
}

/** Why the map cannot set off on a trip now, if it cannot. */
export type MapTripsClosed = 'road' | 'ended';

/**
 * Why the map's trips wait: a trip is under way (the chain refuses another until it arrives), or
 * the season is over. Undefined when the map can set off.
 */
export function mapTripsClosed(where: Whereabouts): MapTripsClosed | undefined {
  if (where.ended) return 'ended';
  return where.onTheRoad ? 'road' : undefined;
}

/** Closes the open panel: the world takes the screen again. */
export function closePanel(): void {
  usePlayerStore.setState({ panel: undefined });
}

/**
 * The panels that can open now, as the game board last worked them out (`useOpenablePanels`).
 * Undefined while no board is mounted: then every panel can open.
 */
let openableNow: readonly GamePanel[] | undefined;

/**
 * Tells `togglePanel` which panels can open now. The game board calls it with the panels it
 * offers, so the dock, the keys, the minimap, and the pads all toggle what the board shows.
 */
export function useOpenablePanels(panels: readonly GamePanel[]): void {
  useLayoutEffect(() => {
    openableNow = panels;
    return () => {
      openableNow = undefined;
    };
  }, [panels]);
}

/**
 * The panel in the player store after the player asks for `panel` (a dock button, its key, the
 * minimap): the panel on screen closes, an available one opens, and one that cannot open where
 * the player is changes nothing. It reads what the board shows (the stored panel only when it is
 * available), never a request the board hides, so a key pressed while a panel cannot open never
 * flips a hidden panel that later opens by itself or swallows the next press (bug 162). Pure.
 *
 * @param stored The panel in the player store, which the board shows only when available.
 * @param available The panels that can open where the player is.
 */
export function toggledPanel(
  stored: GamePanel | undefined,
  panel: GamePanel,
  available: readonly GamePanel[],
): GamePanel | undefined {
  const shown = stored !== undefined && available.includes(stored) ? stored : undefined;
  if (shown === panel) return undefined;
  return available.includes(panel) ? panel : stored;
}

/** Opens a panel, or closes it when it is the open one: the dock, its keys, the minimap. */
export function togglePanel(panel: GamePanel): void {
  const store = usePlayerStore.getState();
  const next = toggledPanel(store.panel, panel, openableNow ?? [panel]);
  if (next === store.panel) return;
  if (next === undefined) closePanel();
  else store.openPanel(next);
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
