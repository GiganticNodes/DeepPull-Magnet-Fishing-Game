import type { LakeId, ToolClass } from '@deeppull/game-data';
import { create } from 'zustand';

import type { CastView } from '../systems/fishing-flow.ts';

/**
 * What the player sees and has decrypted during this visit. It lives in memory only: nothing
 * here is written to `localStorage`, IndexedDB, or a log, and all of it is dropped when the
 * wallet, the chain, or the season instance changes.
 */

export type GamePanel =
  | 'map'
  | 'fishing'
  | 'merchant'
  | 'workshop'
  | 'inventory'
  | 'board'
  | 'stall'
  | 'museum'
  | 'journal'
  | 'settings'
  | 'season';

/** How many decrypted casts the fishing panel keeps on screen. */
export const RECENT_CATCH_LIMIT = 6;

/** A cast the player decrypted, kept so that the last results stay on screen. */
export interface DecryptedCatch {
  readonly recordId: bigint;
  readonly lakeId: LakeId;
  readonly cell: number;
  readonly toolClass: ToolClass;
  readonly view: CastView;
  /** True when the magnet hooked the object lying in the cell, false for a drifter (ADR 0015). */
  readonly hooked: boolean;
}

/**
 * The player's newest cast of this visit, for the figure in the world: the tool from the moment
 * the cast is sent, and the result once it is decrypted.
 */
export interface CurrentCast {
  readonly toolClass: ToolClass;
  readonly view: CastView | undefined;
}

interface PlayerState {
  /** `chainId:game:wallet` of the player this state belongs to. */
  readonly scope: string | undefined;
  /** The panel the player opened. Undefined until then: the place decides what opens first. */
  readonly panel: GamePanel | undefined;
  /** The casts decrypted during this visit, newest first, at most `RECENT_CATCH_LIMIT`. */
  readonly catches: readonly DecryptedCatch[];
  /** The newest cast, undefined before the first one of this visit. */
  readonly currentCast: CurrentCast | undefined;
  /** Makes `scope` the current player. A different player starts with an empty state. */
  readonly enter: (scope: string) => void;
  /** Drops everything, as when the wallet disconnects. */
  readonly leave: () => void;
  readonly openPanel: (panel: GamePanel) => void;
  /** A cast with this tool is being sent: its result is not known yet. */
  readonly startCast: (toolClass: ToolClass) => void;
  /** Keeps a decrypted cast; it is also the result of the current cast. */
  readonly rememberCatch: (decrypted: DecryptedCatch) => void;
}

const EMPTY = { scope: undefined, panel: undefined, catches: [], currentCast: undefined } as const;

export const usePlayerStore = create<PlayerState>()((set, get) => ({
  ...EMPTY,
  enter(scope) {
    if (get().scope !== scope) set({ ...EMPTY, scope });
  },
  leave() {
    set(EMPTY);
  },
  openPanel(panel) {
    set({ panel });
  },
  startCast(toolClass) {
    set({ currentCast: { toolClass, view: undefined } });
  },
  rememberCatch(decrypted) {
    set({
      catches: [decrypted, ...get().catches].slice(0, RECENT_CATCH_LIMIT),
      currentCast: { toolClass: decrypted.toolClass, view: decrypted.view },
    });
  },
}));

/** The scope of a player: one wallet in one season instance on one chain. */
export function playerScope(chainId: number, game: string, wallet: string): string {
  return `${chainId}:${game.toLowerCase()}:${wallet.toLowerCase()}`;
}
