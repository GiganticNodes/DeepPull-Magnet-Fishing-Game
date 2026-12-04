/**
 * When the world may be shown (the loading screen, `screens/loading/WorldLoading.tsx`): never
 * while a model of the starting view is still loading, so the player never sees a stand-in or
 * a model popping in. The world is ready once its scene is mounted, every file it asked for has
 * settled, and it then rendered a few frames in a row without asking for anything new (models
 * placed, materials compiled under the loading screen). Once ready it stays ready: models that
 * stream in later (far lots, lakes, levels of detail) never bring the loading screen back. A
 * long stall still opens the world after `GATE_TIMEOUT_MS`, so a lost file cannot lock the
 * player out. Pure: the caller feeds it the clock and the load counts every frame.
 */

export type GatePhase = 'engine' | 'models' | 'settling' | 'ready';

export interface GateState {
  readonly phase: GatePhase;
  /** From 0 to 1, never going back. */
  readonly progress: number;
  /** When the gate started, in milliseconds of the caller's clock. */
  readonly startedAt: number;
  /** Frames rendered in a row with nothing in flight, and when that run began. */
  readonly quietFrames: number;
  readonly quietSince: number | undefined;
  /** When the world became ready, undefined before. */
  readonly readyAt: number | undefined;
  /** True when the gate opened on its timeout rather than with everything loaded. */
  readonly timedOut: boolean;
}

export interface GateInput {
  /** The caller's clock, in milliseconds. */
  readonly now: number;
  /** True once the scene inside the physics world is mounted (the player, the vehicle, Town). */
  readonly mounted: boolean;
  /** Files asked for and files settled so far (`assets/load-tracker.ts`). */
  readonly started: number;
  readonly settled: number;
}

/** Frames in a row, and at least this long, with nothing in flight before the world shows. */
export const QUIET_FRAMES = 12;
export const QUIET_MS = 700;
/** The world opens after this long whatever is still loading. */
export const GATE_TIMEOUT_MS = 180_000;

/** Shares of the progress bar: the engine starting, the files, and the last quiet frames. */
const ENGINE_SHARE = 0.08;
const SETTLE_SHARE = 0.07;

export function startGate(now: number): GateState {
  return {
    phase: 'engine',
    progress: 0,
    startedAt: now,
    quietFrames: 0,
    quietSince: undefined,
    readyAt: undefined,
    timedOut: false,
  };
}

/** The share of files settled, 0 while nothing was asked for. */
function fileShare(started: number, settled: number): number {
  return started > 0 ? Math.min(1, settled / started) : 0;
}

/** The gate after one more frame. */
export function stepGate(state: GateState, input: GateInput): GateState {
  if (state.phase === 'ready') return state;
  const { now, mounted, started, settled } = input;
  if (now - state.startedAt >= GATE_TIMEOUT_MS) {
    return { ...state, phase: 'ready', progress: 1, readyAt: now, timedOut: true };
  }
  const files = fileShare(started, settled);
  const busy = settled < started;
  let next: GateState;
  if (!mounted || busy) {
    // Files load while the engine starts: both move the bar.
    const progress = (mounted ? ENGINE_SHARE : 0) + files * (1 - ENGINE_SHARE - SETTLE_SHARE);
    next = {
      ...state,
      phase: mounted ? 'models' : 'engine',
      progress,
      quietFrames: 0,
      quietSince: undefined,
    };
  } else {
    const quietSince = state.quietSince ?? now;
    const quietFrames = state.quietFrames + 1;
    const settledFor = Math.min(
      1,
      Math.min(quietFrames / QUIET_FRAMES, (now - quietSince) / QUIET_MS),
    );
    const done = quietFrames >= QUIET_FRAMES && now - quietSince >= QUIET_MS;
    next = {
      ...state,
      phase: done ? 'ready' : 'settling',
      progress: done ? 1 : 1 - SETTLE_SHARE + settledFor * SETTLE_SHARE * 0.99,
      quietFrames,
      quietSince,
      readyAt: done ? now : undefined,
    };
  }
  return { ...next, progress: Math.max(state.progress, Math.min(1, next.progress)) };
}
