import { create } from 'zustand';

/**
 * What the merchant does at his counter, for the scenes of Town. Decoration only: nothing here
 * comes from or goes to the chain.
 *
 * The hook for the merchant's `weigh` clip: a sale at his counter (`MerchantScreen`) calls
 * `startWeigh`, and both the merchant model (`entities/characters/Characters.tsx`) and the
 * counter scale play their weigh at `scaleClipAt(weighStartedAt, now)` of
 * `systems/town/counter-scale.ts`, so the two needles and the merchant's hands stay in step.
 */
interface MerchantState {
  /** When the current or last weigh started, in seconds of `merchantClock`; undefined before. */
  readonly weighStartedAt: number | undefined;
  readonly startWeigh: (at?: number) => void;
}

/** The clock of the weigh: seconds since the page loaded. */
export function merchantClock(): number {
  return performance.now() / 1_000;
}

export const useMerchantStore = create<MerchantState>()((set) => ({
  weighStartedAt: undefined,
  startWeigh(at = merchantClock()) {
    set({ weighStartedAt: at });
  },
}));
