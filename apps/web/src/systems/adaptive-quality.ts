import {
  declineBudget,
  dprOf,
  inclineBudget,
  withinFloor,
  type Quality,
  type RenderBudget,
} from './quality.ts';

/**
 * When the world steps its render budget (ADR 0003, `quality.ts` decides what a step is). The
 * performance monitor gives a verdict every few seconds; this controller adds the hysteresis
 * that keeps a short hitch (turning into a new view, a burst of streaming, another program on
 * the computer) from costing the player picture quality:
 *
 * - a decline is taken only after `declineVerdicts` declining verdicts in a row;
 * - after every change the controller waits `cooldownMs` before it acts again, so the hitch of
 *   the change itself (shaders, streaming at a new radius) is not read as a verdict;
 * - an incline is taken on the first verdict after the cooldown, so a drop always recovers;
 * - when raising the budget made the frames drop again `settleAfterReversals` times, it holds
 *   where it is for `settleMs` instead of swinging, and then adapts again. It never stops for
 *   good, so a budget lowered while the computer was busy comes back once it is free.
 *
 * Pure: the caller passes the time, the player's setting, and the screen's pixel ratio.
 */

export type Verdict = 'incline' | 'decline';

export interface AdaptiveQualityOptions {
  /** Declining verdicts in a row before the budget is lowered. */
  readonly declineVerdicts?: number;
  /** Two verdicts further apart than this are not in a row, in milliseconds. */
  readonly verdictGapMs?: number;
  /** Quiet time after a change, in milliseconds. */
  readonly cooldownMs?: number;
  /** Declines right after an incline before the controller holds still. */
  readonly settleAfterReversals?: number;
  /** How long it holds still, in milliseconds. */
  readonly settleMs?: number;
}

/** The monitor gives a verdict every 2.5 s; two in a row is 5 s of slow frames. */
export const DECLINE_VERDICTS = 2;
export const VERDICT_GAP_MS = 4_000;
export const COOLDOWN_MS = 5_000;
export const SETTLE_AFTER_REVERSALS = 3;
export const SETTLE_MS = 60_000;

export class AdaptiveQuality {
  private current: RenderBudget;
  private readonly declineVerdicts: number;
  private readonly verdictGapMs: number;
  private readonly cooldownMs: number;
  private readonly settleAfterReversals: number;
  private readonly settleMs: number;

  private declines = 0;
  private lastDeclineAt = -Infinity;
  private quietUntil = -Infinity;
  private lastChange: Verdict | undefined;
  private reversals = 0;

  constructor(start: RenderBudget, options: AdaptiveQualityOptions = {}) {
    this.current = start;
    this.declineVerdicts = options.declineVerdicts ?? DECLINE_VERDICTS;
    this.verdictGapMs = options.verdictGapMs ?? VERDICT_GAP_MS;
    this.cooldownMs = options.cooldownMs ?? COOLDOWN_MS;
    this.settleAfterReversals = options.settleAfterReversals ?? SETTLE_AFTER_REVERSALS;
    this.settleMs = options.settleMs ?? SETTLE_MS;
  }

  /** The budget the world renders at now. */
  get budget(): RenderBudget {
    return this.current;
  }

  /** The pixel ratio of the budget now on a screen of the given ratio. */
  pixelRatio(deviceDpr: number): number {
    return dprOf(this.current.dprStep, deviceDpr);
  }

  /**
   * Takes the quality the world renders at from outside (the player changed the setting): the
   * pixel ratio is kept, and the next verdicts start from it.
   */
  syncQuality(quality: Quality): void {
    if (quality !== this.current.quality) this.current = { ...this.current, quality };
  }

  /**
   * Keeps the pixel ratio at or above the floor of the screen, which may change while the game
   * runs (a window moved to another screen, the browser zoom). Returns the new budget when it
   * changed.
   */
  fitScreen(deviceDpr: number): RenderBudget | undefined {
    const next = withinFloor(this.current, deviceDpr);
    if (next === this.current) return undefined;
    this.current = next;
    return next;
  }

  /**
   * One verdict of the performance monitor at `now` (milliseconds). Returns the new budget when
   * the controller changed it, otherwise undefined.
   */
  verdict(
    kind: Verdict,
    now: number,
    ceiling: Quality,
    deviceDpr: number,
  ): RenderBudget | undefined {
    if (kind === 'decline') {
      this.declines = now - this.lastDeclineAt <= this.verdictGapMs ? this.declines + 1 : 1;
      this.lastDeclineAt = now;
    } else {
      this.declines = 0;
      this.lastDeclineAt = -Infinity;
    }
    if (now < this.quietUntil) return undefined;

    if (kind === 'decline') {
      if (this.declines < this.declineVerdicts) return undefined;
      const next = declineBudget(this.current, deviceDpr);
      this.declines = 0;
      if (sameBudget(next, this.current)) return undefined;
      if (this.lastChange === 'incline') this.reversals += 1;
      return this.apply(next, 'decline', now);
    }
    const next = inclineBudget(this.current, ceiling, deviceDpr);
    if (sameBudget(next, this.current)) return undefined;
    return this.apply(next, 'incline', now);
  }

  private apply(next: RenderBudget, change: Verdict, now: number): RenderBudget {
    this.current = next;
    this.lastChange = change;
    this.quietUntil = now + this.cooldownMs;
    if (this.reversals >= this.settleAfterReversals) {
      this.reversals = 0;
      this.quietUntil = now + this.settleMs;
    }
    return next;
  }
}

function sameBudget(a: RenderBudget, b: RenderBudget): boolean {
  return a.dprStep === b.dprStep && a.quality === b.quality;
}

/**
 * The frame rate bounds of the performance monitor for the highest rate it measured: drei's,
 * except that on a screen of 60 Hz the budget comes back from 55 fps instead of 60, so a
 * computer that holds close to its refresh rate but not all of it (a busy machine, a browser
 * tab that misses a frame now and then) does not keep a budget it lowered for good.
 *
 * With a frame rate cap (`maxFps`, Settings, Graphics) the target is the cap, not the screen: a
 * 144 Hz screen held at 60 is on target at 60 fps, even when the monitor measured more before
 * the cap was set. A cap under 60 scales the 60 Hz bounds with it (30: 20 and 27.5).
 */
export function adaptiveBounds(
  refreshRate: number,
  maxFps: number | null = null,
): readonly [number, number] {
  const target = maxFps === null ? refreshRate : Math.min(refreshRate, maxFps);
  if (target > 100) return [60, 100];
  if (maxFps !== null && maxFps < 60) return [(maxFps * 40) / 60, (maxFps * 55) / 60];
  return [40, 55];
}
