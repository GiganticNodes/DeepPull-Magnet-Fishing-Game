import { create } from 'zustand';

/**
 * What the player sees and has decrypted during this visit. It lives in memory only: nothing
 * here is written to `localStorage`, IndexedDB, or a log, and all of it is dropped when the
 * wallet, the chain, or the season instance changes.
 */

export type GamePanel = 'map' | 'fishing' | 'merchant' | 'workshop';

/** A cast result the player decrypted, kept so that the last catch stays on screen. */
export interface DecryptedCatch {
  readonly recordId: bigint;
  /** Result of the cast, 0 to 6. */
  readonly result: number;
  /** Item code, 0 when nothing left the lakebed. */
  readonly code: number;
  readonly grams: number;
  readonly value: bigint;
}

interface PlayerState {
  /** `chainId:game:wallet` of the player this state belongs to. */
  readonly scope: string | undefined;
  readonly panel: GamePanel;
  readonly lastCatch: DecryptedCatch | undefined;
  /** Makes `scope` the current player. A different player starts with an empty state. */
  readonly enter: (scope: string) => void;
  /** Drops everything, as when the wallet disconnects. */
  readonly leave: () => void;
  readonly openPanel: (panel: GamePanel) => void;
  readonly rememberCatch: (lastCatch: DecryptedCatch) => void;
}

const EMPTY = { scope: undefined, panel: 'map', lastCatch: undefined } as const;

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
  rememberCatch(lastCatch) {
    set({ lastCatch });
  },
}));

/** The scope of a player: one wallet in one season instance on one chain. */
export function playerScope(chainId: number, game: string, wallet: string): string {
  return `${chainId}:${game.toLowerCase()}:${wallet.toLowerCase()}`;
}
