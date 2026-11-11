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
}

interface PlayerState {
  /** `chainId:game:wallet` of the player this state belongs to. */
  readonly scope: string | undefined;
  /** The panel the player opened. Undefined until then: the place decides what opens first. */
  readonly panel: GamePanel | undefined;
  /** The casts decrypted during this visit, newest first, at most `RECENT_CATCH_LIMIT`. */
  readonly catches: readonly DecryptedCatch[];
  /** Makes `scope` the current player. A different player starts with an empty state. */
  readonly enter: (scope: string) => void;
  /** Drops everything, as when the wallet disconnects. */
  readonly leave: () => void;
  readonly openPanel: (panel: GamePanel) => void;
  readonly rememberCatch: (decrypted: DecryptedCatch) => void;
}

const EMPTY = { scope: undefined, panel: undefined, catches: [] } as const;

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
  rememberCatch(decrypted) {
    set({ catches: [decrypted, ...get().catches].slice(0, RECENT_CATCH_LIMIT) });
  },
}));

/** The scope of a player: one wallet in one season instance on one chain. */
export function playerScope(chainId: number, game: string, wallet: string): string {
  return `${chainId}:${game.toLowerCase()}:${wallet.toLowerCase()}`;
}
