import { dprOf } from '../../systems/quality.ts';
import { FRAME_BUDGET, type WorldCounters } from './world-counters.ts';

/**
 * What the debug overlay shows: each counter of the world against its PRD 19 budget. Pure.
 */

/** The frame rate a device must hold (PRD 19): 60 on a laptop, 30 on a phone. */
export const FPS_FLOOR = { desktop: 60, phone: 30 } as const;

export interface OverlayRow {
  readonly key: keyof WorldCounters;
  readonly label: string;
  readonly value: string;
  /** The budget, as it reads after the value: `300`. Undefined for a counter without one. */
  readonly budget: string | undefined;
  /** True when the value breaks its budget. */
  readonly over: boolean;
}

/** One decimal at most, none when it is zero: `12.4`, `80`. */
function oneDecimal(value: number): string {
  return value.toFixed(1).replace(/\.0$/, '');
}

/** A count in few characters: `950`, `12.4k`, `512k`, `1.2M`. */
export function compactCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  if (value < 10_000) return String(Math.round(value));
  if (value < 100_000) return `${oneDecimal(value / 1_000)}k`;
  if (value < 1_000_000) return `${Math.round(value / 1_000)}k`;
  return `${oneDecimal(value / 1_000_000)}M`;
}

/**
 * The render resolution: the share of the screen's pixels the canvas draws and the size of its
 * drawing buffer, `100% 1920x1080`. Empty before the first measured frame.
 */
export function resolutionText(counters: Readonly<WorldCounters>): string {
  if (counters.pixelRatio <= 0 || counters.screenRatio <= 0) return '-';
  const share = Math.round((counters.pixelRatio / counters.screenRatio) * 100);
  return `${share}% ${counters.canvasWidth}x${counters.canvasHeight}`;
}

/**
 * True when the canvas draws fewer pixels than the sharpest ratio the world uses on this screen
 * (`DPR_STEPS`): the runtime adaptation lowered the resolution.
 */
export function resolutionLowered(counters: Readonly<WorldCounters>): boolean {
  if (counters.pixelRatio <= 0 || counters.screenRatio <= 0) return false;
  return counters.pixelRatio < dprOf(0, counters.screenRatio) - 0.02;
}

/**
 * The rows of the overlay.
 *
 * @param fpsFloor The frame rate this device must hold. A frame rate of 0 means nothing was
 *   measured yet and is not flagged.
 */
export function overlayRows(counters: Readonly<WorldCounters>, fpsFloor: number): OverlayRow[] {
  return [
    {
      key: 'fps',
      label: 'fps',
      value: String(Math.round(counters.fps)),
      budget: undefined,
      over: counters.fps > 0 && counters.fps < fpsFloor,
    },
    {
      key: 'drawCalls',
      label: 'Calls',
      value: compactCount(counters.drawCalls),
      budget: compactCount(FRAME_BUDGET.drawCalls),
      over: counters.drawCalls > FRAME_BUDGET.drawCalls,
    },
    {
      key: 'triangles',
      label: 'Tris',
      value: compactCount(counters.triangles),
      budget: compactCount(FRAME_BUDGET.triangles),
      over: counters.triangles > FRAME_BUDGET.triangles,
    },
    {
      key: 'loadedChunks',
      label: 'Chunks',
      value: compactCount(counters.loadedChunks),
      budget: undefined,
      over: false,
    },
    {
      key: 'pixelRatio',
      label: 'Res',
      value: resolutionText(counters),
      budget: undefined,
      over: resolutionLowered(counters),
    },
  ];
}
