import type { AppBase } from 'playcanvas';

/**
 * The frame rate cap of a host: on a screen faster than the cap (120, 144, 240 Hz) the host draws
 * only some of the screen's refreshes, so the game draws at most `maxFps` frames a second and
 * leaves the rest of the time to the computer. Nothing else changes: a skipped refresh runs no
 * update at all, so the next drawn frame gets the whole time since the last one as its delta (the
 * physics keeps its fixed 1/60 s step, and the clock, animations, and traffic keep their speed).
 */

/**
 * How early a refresh may come and still be drawn, in milliseconds. A 60 Hz screen delivers
 * refreshes a little off 16.67 ms (59.94 Hz panels, timer jitter): without this slack a refresh
 * that came 0.1 ms early would be skipped and that screen would drop to 30 fps.
 */
export const FRAME_EARLY_MS = 3;

/**
 * How far the next due time may lie past one interval after the frame just drawn, in
 * milliseconds. Due times advance by exactly one interval per drawn frame, which holds the
 * average at the cap on fast screens; on a screen a hair faster than the cap (60.05 Hz) they
 * would run ahead of its refreshes and skip one now and then, so they are held this close.
 */
export const FRAME_SLACK_MS = 2;

/** Decides which refreshes of the screen the host draws. Pure: it takes timestamps. */
export class FrameLimiter {
  private interval = 0;
  private early = 0;
  private slack = 0;
  private cap: number | null = null;
  /** When the next frame is due, in milliseconds; null before the first frame. */
  private due: number | null = null;

  constructor(maxFps: number | null = null) {
    this.setMaxFps(maxFps);
  }

  /** The cap in frames per second, null when unlimited. */
  get maxFps(): number | null {
    return this.cap;
  }

  /**
   * Sets the cap. Null, zero, a negative, or a value that is not finite means unlimited. The
   * next refresh is drawn whatever the old cap planned.
   */
  setMaxFps(maxFps: number | null): void {
    const cap = maxFps !== null && Number.isFinite(maxFps) && maxFps > 0 ? maxFps : null;
    this.cap = cap;
    this.interval = cap === null ? 0 : 1_000 / cap;
    // Never more than a fifth of the interval, so a high cap still skips the refreshes it must.
    this.early = Math.min(FRAME_EARLY_MS, this.interval * 0.2);
    this.slack = Math.min(FRAME_SLACK_MS, this.interval * 0.12);
    this.due = null;
  }

  /**
   * True when the refresh at `now` (milliseconds, the `requestAnimationFrame` timestamp) is
   * drawn. Call it once per refresh, in order.
   */
  admit(now: number): boolean {
    if (this.interval === 0) return true;
    const due = this.due;
    if (due === null) {
      this.due = now + this.interval;
      return true;
    }
    if (now < due - this.early) return false;
    let next = Math.min(due + this.interval, now + this.interval + this.slack);
    // Behind after a slow frame or a hidden tab: start over from here rather than draw a burst of
    // frames to catch up.
    if (next < now) next = now + this.interval;
    this.due = next;
    return true;
  }
}

/**
 * Puts `limiter` in front of the application's main loop. PlayCanvas asks for its `tick` on every
 * refresh (`AppBase.tick`, which the engine lets subclasses replace); a refused refresh only asks
 * for the next one, so the application's own clock (`_time`) still holds the last drawn frame and
 * the next drawn frame's delta covers the skipped refreshes. Pausing still works: `cancelTick`
 * cancels whichever request is pending. Returns how to take the limiter out again.
 */
export function limitFrames(app: AppBase, limiter: FrameLimiter): () => void {
  const tick = app.tick;
  const limited: AppBase['tick'] = (timestamp, xrFrame) => {
    // A WebXR session sets its own rate; the cap is for the screen.
    if (xrFrame !== undefined || limiter.admit(timestamp ?? performance.now())) {
      tick(timestamp, xrFrame);
    } else {
      app.requestAnimationFrame();
    }
  };
  app.tick = limited;
  return () => {
    if (app.tick === limited) app.tick = tick;
  };
}
