/**
 * What the world measures for the debug overlay (ADR 0003 "Measure", PRD 19 budgets). Code
 * inside the frame loop writes these fields directly, without React; the overlay reads them a
 * few times per second. Nothing here is game state.
 */
export interface WorldCounters {
  /** Frames per second over the last measurement. */
  fps: number;
  /** Draw calls of the last frame (`app.stats.drawCalls.total`). Budget: 300. */
  drawCalls: number;
  /** Triangles drawn in the last frame (`triangle-counter.ts`). Budget: 500,000. */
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
};

/** The budgets of PRD 19 per frame. */
export const FRAME_BUDGET = { drawCalls: 300, triangles: 500_000 } as const;
