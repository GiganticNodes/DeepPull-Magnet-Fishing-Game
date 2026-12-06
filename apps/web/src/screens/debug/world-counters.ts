import type { Quality } from '../../systems/quality.ts';

/**
 * What the world measures for the debug overlay (ADR 0003 "Measure", PRD 19 budgets). Code
 * inside the frame loop writes these fields directly, without React; the overlay reads them a
 * few times per second. Nothing here is game state.
 */
export interface WorldCounters {
  /** Frames per second over the last measurement. */
  fps: number;
  /** Draw calls of the last frame (`app.stats.drawCalls.total`). Budget: `FRAME_BUDGETS`. */
  drawCalls: number;
  /** Triangles drawn in the last frame (`triangle-counter.ts`). Budget: `FRAME_BUDGETS`. */
  triangles: number;
  /** Terrain chunks loaded now. Task 1 writes it. */
  loadedChunks: number;
  /** Canvas pixels per CSS pixel of the last frame: the render scale of the adaptation. */
  pixelRatio: number;
  /** The screen's own pixel ratio (`window.devicePixelRatio`) in the last frame. */
  screenRatio: number;
  /** The size of the drawing buffer in the last frame, in pixels. */
  canvasWidth: number;
  canvasHeight: number;
  /** Sounds playing now: steered loops and one-shots (`systems/audio`). */
  audioVoices: number;
  /** Milliseconds the audio's frame step took, smoothed. Budget: `AUDIO_MS_BUDGET`. */
  audioMs: number;
}

/** The one set of counters of the world. */
export const worldCounters: WorldCounters = {
  fps: 0,
  drawCalls: 0,
  triangles: 0,
  loadedChunks: 0,
  pixelRatio: 0,
  screenRatio: 0,
  canvasWidth: 0,
  canvasHeight: 0,
  audioVoices: 0,
  audioMs: 0,
};

/** The main thread time the audio may take per frame, in milliseconds. */
export const AUDIO_MS_BUDGET = 0.5;

/** A per frame budget: draw calls and triangles. */
export interface FrameBudget {
  readonly drawCalls: number;
  readonly triangles: number;
}

/**
 * The per frame budget of each render preset (PRD 19, ADR 0007 point 5): medium keeps PRD 19's
 * 300 draw calls and 500,000 triangles for the mid range laptop, high may use 500 and 1,500,000.
 * Low has no number of its own and is held to medium's.
 */
export const FRAME_BUDGETS: Readonly<Record<Quality, FrameBudget>> = {
  low: { drawCalls: 300, triangles: 500_000 },
  medium: { drawCalls: 300, triangles: 500_000 },
  high: { drawCalls: 500, triangles: 1_500_000 },
};

/** The budget of PRD 19 per frame: the medium preset's. */
export const FRAME_BUDGET: FrameBudget = FRAME_BUDGETS.medium;
