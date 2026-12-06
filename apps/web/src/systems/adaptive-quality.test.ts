import { describe, expect, it } from 'vitest';

import { FrameLimiter } from '../engine/host/frame-limiter.ts';
import { PerformanceSampler, type PerformanceEvent } from '../engine/host/performance-sampler.ts';
import {
  AdaptiveQuality,
  COOLDOWN_MS,
  SETTLE_MS,
  adaptiveBounds,
  type Verdict,
} from './adaptive-quality.ts';

/** The performance monitor gives a verdict every 2.5 s. */
const VERDICT_EVERY_MS = 2_500;

function run(
  controller: AdaptiveQuality,
  verdicts: readonly Verdict[],
  options: { start?: number; screen?: number } = {},
): string[] {
  const { start = 0, screen = 2 } = options;
  return verdicts.map((kind, index) => {
    controller.verdict(kind, start + index * VERDICT_EVERY_MS, 'high', screen);
    return `${controller.pixelRatio(screen)}:${controller.budget.quality}`;
  });
}

describe('adaptive quality', () => {
  it('ignores a single slow verdict, such as a hitch while turning or running', () => {
    const controller = new AdaptiveQuality({ dprStep: 0, quality: 'high' });
    const seen = run(controller, ['decline', 'incline', 'decline', 'incline']);
    expect(seen).toEqual(['1.75:high', '1.75:high', '1.75:high', '1.75:high']);
  });

  it('lowers the preset after slow frames in a row, and the resolution only at the lowest', () => {
    const controller = new AdaptiveQuality({ dprStep: 0, quality: 'high' });
    const seen = run(controller, Array<Verdict>(16).fill('decline'));
    // Two verdicts in a row, then a quiet time of COOLDOWN_MS before the next pair counts.
    expect(seen.indexOf('1.75:medium')).toBe(1);
    expect(seen).toContain('1.75:low');
    expect(seen.at(-1)).toBe('1.5:low');
    // Never past the floor of a ratio 2 screen.
    expect(seen.every((entry) => !entry.startsWith('1.25') && !entry.startsWith('1:'))).toBe(true);
  });

  it('never lowers the resolution of a screen of ratio 1.5 and less', () => {
    for (const screen of [1, 1.25, 1.5]) {
      const controller = new AdaptiveQuality({ dprStep: 0, quality: 'high' });
      run(controller, Array<Verdict>(30).fill('decline'), { screen });
      expect(controller.budget.quality).toBe('low');
      expect(controller.pixelRatio(screen)).toBe(screen);
    }
  });

  it('waits a quiet time after every change', () => {
    const controller = new AdaptiveQuality({ dprStep: 0, quality: 'high' });
    controller.verdict('decline', 0, 'high', 1);
    expect(controller.verdict('decline', 2_500, 'high', 1)).toEqual({
      dprStep: 0,
      quality: 'medium',
    });
    // Inside the quiet time nothing changes, whichever way the frames go.
    expect(controller.verdict('incline', 2_500 + COOLDOWN_MS - 1, 'high', 1)).toBeUndefined();
    expect(controller.budget.quality).toBe('medium');
    // After it, a recovery is taken at once.
    expect(controller.verdict('incline', 2_500 + COOLDOWN_MS, 'high', 1)?.quality).toBe('high');
  });

  it('recovers the resolution first and never rises above the setting', () => {
    const controller = new AdaptiveQuality({ dprStep: 1, quality: 'low' });
    controller.verdict('incline', 0, 'medium', 2);
    expect(controller.pixelRatio(2)).toBe(1.75);
    expect(controller.budget.quality).toBe('low');
    controller.verdict('incline', COOLDOWN_MS, 'medium', 2);
    expect(controller.budget.quality).toBe('medium');
    expect(controller.verdict('incline', 2 * COOLDOWN_MS, 'medium', 2)).toBeUndefined();
  });

  it('holds still for a while after swinging, then adapts again', () => {
    const controller = new AdaptiveQuality(
      { dprStep: 0, quality: 'high' },
      { cooldownMs: 0, settleAfterReversals: 2 },
    );
    let now = 0;
    const step = (kind: Verdict) => {
      now += VERDICT_EVERY_MS;
      return controller.verdict(kind, now, 'high', 1);
    };
    // Down, up, down (one reversal), up, down (two): it settles at medium.
    for (const kind of ['decline', 'decline', 'incline', 'decline', 'decline'] as const) {
      step(kind);
    }
    step('incline');
    step('decline');
    expect(step('decline')?.quality).toBe('medium');
    expect(step('incline')).toBeUndefined();
    expect(controller.budget.quality).toBe('medium');
    // After the settle time it comes back.
    now += SETTLE_MS;
    expect(step('incline')?.quality).toBe('high');
  });

  it('follows the setting and the screen it is on', () => {
    const controller = new AdaptiveQuality({ dprStep: 1, quality: 'high' });
    controller.syncQuality('low');
    expect(controller.budget).toEqual({ dprStep: 1, quality: 'low' });
    // Step 1 is 1.5 on a ratio 2 screen and fine; moved to a ratio 1.25 screen it is 1.25 too.
    expect(controller.fitScreen(2)).toBeUndefined();
    expect(controller.pixelRatio(1.25)).toBe(1.25);
    const stretched = new AdaptiveQuality({ dprStep: 3, quality: 'medium' });
    expect(stretched.fitScreen(1.25)).toEqual({ dprStep: 0, quality: 'medium' });
  });

  it('recovers on a 60 Hz screen from 55 fps', () => {
    expect(adaptiveBounds(64)).toEqual([40, 55]);
    expect(adaptiveBounds(144)).toEqual([60, 100]);
  });

  it('takes a frame rate cap as the target, not the screen', () => {
    expect(adaptiveBounds(144, 60)).toEqual([40, 55]);
    expect(adaptiveBounds(144, null)).toEqual([60, 100]);
    expect(adaptiveBounds(240, 30)).toEqual([20, 27.5]);
    expect(adaptiveBounds(60, 30)).toEqual([20, 27.5]);
  });

  it('keeps the budget of a 144 Hz screen capped at 60, measured fast before the cap', () => {
    const sampler = new PerformanceSampler({ bounds: (rate) => adaptiveBounds(rate, 60) });
    const limiter = new FrameLimiter(null);
    const period = 1_000 / 144;
    const events: PerformanceEvent[] = [];
    const refreshes = (from: number, to: number): void => {
      for (let index = Math.ceil(from / period); index * period < to; index += 1) {
        const now = index * period;
        if (limiter.admit(now)) events.push(...sampler.sample(now));
      }
    };
    // Unlimited for 5 s (the monitor measures 144), then the cap of 60 for 20 s.
    refreshes(0, 5_000);
    limiter.setMaxFps(60);
    events.length = 0;
    refreshes(5_000, 25_000);
    expect(events).not.toContain('decline');
    expect(events).toContain('incline');
  });
});
