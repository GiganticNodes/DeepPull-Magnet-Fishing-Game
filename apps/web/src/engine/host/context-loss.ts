/**
 * What the host does when the browser takes its WebGL context away (bug 149). PlayCanvas asks
 * the browser to give the context back (`webglcontextlost` with `preventDefault`) and rebuilds
 * its resources when it does (`devicerestored`). A context that stays lost, because the GPU
 * process crashed again or the browser blocked 3D for the page, left the canvas blank behind the
 * HUD without a word. The watch waits `CONTEXT_RESTORE_GRACE_MS` for the context to come back,
 * then gives up once, so the world layer can say so and offer to reload the 3D view.
 */

/** How long a lost context may take to come back before the host gives up, ms. */
export const CONTEXT_RESTORE_GRACE_MS = 5_000;

/** Runs `run` after `ms`; returns how to cancel it. */
export type Schedule = (run: () => void, ms: number) => () => void;

/** The default schedule: `setTimeout`. */
export const scheduleTimeout: Schedule = (run, ms) => {
  const handle = setTimeout(run, ms);
  return () => {
    clearTimeout(handle);
  };
};

export class ContextLossWatch {
  private cancel: (() => void) | undefined;
  private gaveUp = false;
  private readonly onGiveUp: () => void;
  private readonly schedule: Schedule;
  private readonly graceMs: number;

  constructor(
    onGiveUp: () => void,
    schedule: Schedule = scheduleTimeout,
    graceMs: number = CONTEXT_RESTORE_GRACE_MS,
  ) {
    this.onGiveUp = onGiveUp;
    this.schedule = schedule;
    this.graceMs = graceMs;
  }

  /** True while the context is lost and the grace has not run out. */
  get waiting(): boolean {
    return this.cancel !== undefined;
  }

  /** The device lost its context: the grace starts, unless it already runs or ran out. */
  lost(): void {
    if (this.cancel !== undefined || this.gaveUp) return;
    this.cancel = this.schedule(() => {
      this.cancel = undefined;
      this.gaveUp = true;
      this.onGiveUp();
    }, this.graceMs);
  }

  /** The device has its context again: nothing to report. */
  restored(): void {
    this.cancel?.();
    this.cancel = undefined;
  }

  /** The host goes away: no report after it. */
  dispose(): void {
    this.restored();
    this.gaveUp = true;
  }
}
