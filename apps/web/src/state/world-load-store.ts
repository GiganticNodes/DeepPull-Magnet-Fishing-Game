import { create } from 'zustand';

import type { GatePhase } from '../systems/world-readiness.ts';

/**
 * What the loading screen shows (`screens/loading/WorldLoading.tsx`): the phase of the world's
 * readiness gate and its progress, written by the gate inside the world (`WorldReadiness`) and
 * reset each time a world starts (`WorldLayer`). `ready` also turns true when the device cannot
 * show the world at all, so the panels are never covered for nothing. Not confidential.
 */
export interface WorldLoadState {
  readonly phase: GatePhase;
  /** From 0 to 1. */
  readonly progress: number;
  readonly ready: boolean;
  /** When the game board asked for the world (`performance.now()`). */
  readonly begunAt: number;
  /** Milliseconds from `begunAt` to the world's first whole frame, once ready. */
  readonly loadMs: number | undefined;
  /** A new world starts loading: the loading screen covers it again. */
  readonly begin: () => void;
  readonly report: (phase: GatePhase, progress: number) => void;
  /** The world cannot be shown (no WebGL): nothing to wait for. */
  readonly skip: () => void;
}

export const useWorldLoadStore = create<WorldLoadState>()((set, get) => ({
  phase: 'engine',
  progress: 0,
  ready: false,
  begunAt: 0,
  loadMs: undefined,
  begin() {
    set({
      phase: 'engine',
      progress: 0,
      ready: false,
      begunAt: performance.now(),
      loadMs: undefined,
    });
  },
  report(phase, progress) {
    const current = get();
    const ready = phase === 'ready';
    // The bar moves in whole percents: the screen re-renders a hundred times at most.
    const shown = Math.floor(progress * 100) / 100;
    if (current.phase === phase && current.progress === shown && current.ready === ready) return;
    set({
      phase,
      progress: shown,
      ready,
      loadMs: ready ? performance.now() - current.begunAt : undefined,
    });
  },
  skip() {
    set({ phase: 'ready', progress: 1, ready: true });
  },
}));
