/**
 * Development aid: `window.__deepPullCamera.frames` keeps the last frames of the on foot camera
 * (the feet as stepped and as drawn, the aim, the goal before and after the wall ray, the ground
 * under the goal, the eased camera, and the final camera), for checks of camera shake. Production
 * builds have none of it.
 */

/** One frame of the on foot camera as the trace keeps it. */
export interface CameraFrame {
  readonly at: number;
  readonly feetY: number;
  readonly drawnY: number;
  readonly aimY: number;
  readonly goalY: number;
  /** The wall ray's hit along the line to the goal, in meters; -1 without a hit. */
  readonly wallHit: number;
  readonly underY: number;
  readonly viewY: number;
  readonly x: number;
  readonly z: number;
}

/** Frames the trace keeps. */
const TRACE_FRAMES = 4_000;

export function traceCamera(frame: CameraFrame): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return;
  const host = window as { __deepPullCamera?: { frames: CameraFrame[] } };
  host.__deepPullCamera ??= { frames: [] };
  const frames = host.__deepPullCamera.frames;
  frames.push(frame);
  if (frames.length > TRACE_FRAMES) frames.splice(0, frames.length - TRACE_FRAMES);
}
