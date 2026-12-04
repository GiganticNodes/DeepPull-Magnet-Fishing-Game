import type { WorldCounters } from './world-counters.ts';

/**
 * Turns frames into the counters of the debug overlay: the draw calls and triangles of the last
 * whole frame, and the frame rate over a short window so the number does not flicker. Pure:
 * the probe in the canvas feeds it the time and what the graphics device counted.
 */

/** The frame rate is counted over this window, in milliseconds. */
export const FPS_WINDOW_MS = 500;

/** What the renderer counted for one frame. */
export interface FrameInfo {
  readonly calls: number;
  readonly triangles: number;
}

export interface FrameMeter {
  /** Records one frame that ended at `nowMs` and drew what `info` says. */
  readonly frame: (nowMs: number, info: FrameInfo) => void;
}

/**
 * A meter that writes into `counters`.
 *
 * @param startMs When measuring starts: the first window runs from here.
 */
export function createFrameMeter(counters: WorldCounters, startMs: number): FrameMeter {
  let windowStart = startMs;
  let frames = 0;
  return {
    frame(nowMs, info) {
      counters.drawCalls = info.calls;
      counters.triangles = info.triangles;
      frames += 1;
      const elapsed = nowMs - windowStart;
      if (elapsed >= FPS_WINDOW_MS) {
        counters.fps = Math.round((frames * 1_000) / elapsed);
        frames = 0;
        windowStart = nowMs;
      }
    },
  };
}
