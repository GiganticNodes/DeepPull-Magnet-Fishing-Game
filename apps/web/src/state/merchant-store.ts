import { create } from 'zustand';

/**
 * What the merchant does at his counter, for the scenes of Town. Decoration only: nothing here
 * comes from or goes to the chain.
 *
 * The hook for the merchant's `weigh` clip: whatever starts it (the merchant model once it
 * plays clips, for example when the player sells at his counter) calls `startWeigh` with the
 * time it starts the clip, and plays the clip at `scaleClipAt(weighStartedAt, now)` of
 * `systems/town/counter-scale.ts`. The counter scale already follows `weighStartedAt`, so the
 * two needles and the merchant's hands stay in step. Nothing starts a weigh yet.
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
