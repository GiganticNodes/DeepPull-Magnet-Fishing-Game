import { dprOf } from '../../systems/quality.ts';
import {
  AUDIO_MS_BUDGET,
  FRAME_BUDGET,
  type FrameBudget,
  type WorldCounters,
} from './world-counters.ts';

/**
 * What the debug overlay shows: each counter of the world against the PRD 19 budget of the
 * preset it renders with. Pure.
 */

/** The frame rate a device must hold (PRD 19): 60 on a laptop, 30 on a phone. */
export const FPS_FLOOR = { desktop: 60, phone: 30 } as const;

/**
 * How far under a frame rate cap the meter may read without a flag. The meter counts whole frames
 * in windows of about half a second, so a world held at exactly 60 reads 58 to 62.
 */
export const FPS_CAP_READ_SLACK = 3;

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
 * @param fpsCap The frame rate cap the player chose (Settings, Graphics), null for unlimited. It
 *   shows after the frame rate (`60 / max 60`), and a cap under the floor lowers the floor to it.
 * @param budget The draw call and triangle budget of the preset the world renders with
 *   (`FRAME_BUDGETS`); medium's when not given.
 */
export function overlayRows(
  counters: Readonly<WorldCounters>,
  fpsFloor: number,
  fpsCap: number | null = null,
  budget: FrameBudget = FRAME_BUDGET,
): OverlayRow[] {
  const fpsTarget = fpsCap === null ? fpsFloor : Math.min(fpsFloor, fpsCap) - FPS_CAP_READ_SLACK;
  return [
    {
      key: 'fps',
      label: 'fps',
      value: String(Math.round(counters.fps)),
      budget: fpsCap === null ? undefined : `max ${String(fpsCap)}`,
      over: counters.fps > 0 && counters.fps < fpsTarget,
    },
    {
      key: 'drawCalls',
      label: 'Calls',
      value: compactCount(counters.drawCalls),
      budget: compactCount(budget.drawCalls),
      over: counters.drawCalls > budget.drawCalls,
    },
    {
      key: 'triangles',
      label: 'Tris',
      value: compactCount(counters.triangles),
      budget: compactCount(budget.triangles),
      over: counters.triangles > budget.triangles,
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
    {
      key: 'audioMs',
      label: 'Audio',
      value: `${String(Math.round(counters.audioVoices))} / ${counters.audioMs.toFixed(2)}ms`,
      budget: `${String(AUDIO_MS_BUDGET)}ms`,
      over: counters.audioMs > AUDIO_MS_BUDGET,
    },
  ];
}
