import { describe, expect, it } from 'vitest';

import { WEATHER_SLOT_SECONDS, weatherMixAt, type WeatherMix } from '../weather/weather.ts';
import { formatGameClock, gameHourAt } from './clock.ts';
import {
  LARGE_DRIFT_SECONDS,
  LARGE_SLEW_AHEAD,
  MIN_RATE,
  SMALL_SLEW,
  SmoothClock,
  UNWATCHED_GAP_SECONDS,
} from './smooth-clock.ts';

/** A frame every 16 ms. */
const FRAME_MS = 16;

/**
 * Runs `clock` frame by frame for `seconds` and returns every shown time. `trusted` gives the
 * caller's chain time at a monotonic time; `unseen` whether the world is hidden then.
 */
function run(
  clock: SmoothClock,
  fromMs: number,
  seconds: number,
  trusted: (nowMs: number) => number,
  unseen: (nowMs: number) => boolean = () => false,
): number[] {
  const shown: number[] = [];
  for (let nowMs = fromMs; nowMs <= fromMs + seconds * 1_000; nowMs += FRAME_MS) {
    shown.push(clock.read({ nowMs, trusted: trusted(nowMs), unseen: unseen(nowMs) }));
  }
  return shown;
}

/** Steps between consecutive shown times, in chain seconds. */
function steps(shown: readonly number[]): number[] {
  return shown.slice(1).map((value, index) => value - (shown[index] ?? value));
}

/** A clock that has been on screen once at `trusted`, at monotonic time `nowMs`. */
function seenClock(nowMs: number, trusted: number): SmoothClock {
  const clock = new SmoothClock();
  clock.read({ nowMs, trusted, unseen: false });
  return clock;
}

describe('the smooth clock of the world', () => {
  it('advances every frame between sparse, coarse chain readings: one game minute per second', () => {
    // A local node read every 4 s: the offset is a whole second that wobbles by one.
    const chainAhead = 4_000;
    const wallAtZero = 1_796_000_000;
    let offset = chainAhead;
    const trusted = (nowMs: number): number => {
      if (Math.floor(nowMs / 4_000) !== Math.floor((nowMs - FRAME_MS) / 4_000)) {
        offset = chainAhead + (Math.floor(nowMs / 4_000) % 2 === 0 ? 0 : 1);
      }
      return wallAtZero + nowMs / 1_000 + offset;
    };
    const clock = seenClock(0, trusted(0));
    const shown = run(clock, FRAME_MS, 120, trusted);
    for (const step of steps(shown)) {
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan((FRAME_MS / 1_000) * (1 + SMALL_SLEW) + 1e-9);
    }
    // The HUD minute changes once per real second, never skipping one and never repeating.
    const minutes = shown
      .filter((_, index) => index % Math.round(1_000 / FRAME_MS) === 0)
      .map((seconds) => formatGameClock(gameHourAt(seconds)));
    const changes = minutes.slice(1).filter((minute, index) => minute !== minutes[index]).length;
    expect(changes).toBeGreaterThanOrEqual(minutes.length - 3);
    // And it stays on the chain clock.
    const last = shown.at(-1) ?? 0;
    expect(Math.abs(last - trusted(120_000))).toBeLessThan(1.5);
  });

  it('ignores the one second wobble of the readings', () => {
    const clock = seenClock(0, 1_000);
    const shown = run(
      clock,
      FRAME_MS,
      30,
      (nowMs) => 1_000 + nowMs / 1_000 + (nowMs > 10_000 ? 1 : 0),
    );
    for (const step of steps(shown)) expect(step).toBeCloseTo(FRAME_MS / 1_000, 9);
  });

  it('slews a small drift away smoothly instead of jumping', () => {
    const clock = seenClock(0, 5_000);
    // The chain turns out to be 20 s ahead: a new reading re-anchors the reference.
    const trusted = (nowMs: number): number => 5_000 + nowMs / 1_000 + 20;
    const shown = run(clock, FRAME_MS, 180, trusted);
    for (const step of steps(shown)) {
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThanOrEqual((FRAME_MS / 1_000) * (1 + SMALL_SLEW) + 1e-9);
    }
    // It runs a quarter fast at most: 5 s of the drift are gone after 20 s, all within 3 minutes.
    const after20 = shown[Math.round(20_000 / FRAME_MS) - 1] ?? 0;
    expect(trusted(20_000) - after20).toBeCloseTo(15, 1);
    expect(Math.abs(trusted(180_000) - (shown.at(-1) ?? 0))).toBeLessThan(0.2);
  });

  it('closes a large drift ahead in one step while the tab is hidden, and only then', () => {
    const hours = 3 * 3_600;
    const trusted = (nowMs: number): number => 9_000 + nowMs / 1_000 + (nowMs >= 1_000 ? hours : 0);

    const visible = seenClock(0, trusted(0));
    const onScreen = run(visible, FRAME_MS, 10, trusted);
    for (const step of steps(onScreen)) {
      expect(step).toBeLessThanOrEqual((FRAME_MS / 1_000) * (1 + LARGE_SLEW_AHEAD) + 1e-9);
    }
    expect(trusted(10_000) - (onScreen.at(-1) ?? 0)).toBeGreaterThan(LARGE_DRIFT_SECONDS);

    const hidden = seenClock(0, trusted(0));
    const unseen = (nowMs: number): boolean => nowMs >= 1_000 && nowMs < 1_100;
    const behindTheCurtain = run(hidden, FRAME_MS, 10, trusted, unseen);
    const jumped = behindTheCurtain[Math.round(1_100 / FRAME_MS)] ?? 0;
    expect(Math.abs(jumped - trusted(1_100))).toBeLessThan(0.05);
    // Back on screen it runs at real time again.
    for (const step of steps(behindTheCurtain.slice(Math.round(1_200 / FRAME_MS)))) {
      expect(step).toBeCloseTo(FRAME_MS / 1_000, 9);
    }
  });

  it('catches up at once after a long gap without frames (a throttled or sleeping tab)', () => {
    const clock = seenClock(0, 100);
    const later = 60_000;
    const trusted = 100 + later / 1_000 + 600;
    expect(UNWATCHED_GAP_SECONDS).toBeLessThan(later / 1_000);
    expect(clock.read({ nowMs: later, trusted, unseen: false })).toBeCloseTo(trusted, 6);
  });

  it('never moves backwards, even when the chain turns out to be far behind', () => {
    const clock = seenClock(0, 50_000);
    // A node restarted, or a clock set back: ten in game hours behind, hidden or not.
    const trusted = (nowMs: number): number => 50_000 + nowMs / 1_000 - 600;
    const unseen = (nowMs: number): boolean => nowMs < 5_000;
    const shown = run(clock, FRAME_MS, 600, trusted, unseen);
    for (const step of steps(shown)) {
      expect(step).toBeGreaterThanOrEqual((FRAME_MS / 1_000) * MIN_RATE - 1e-9);
    }
    // It slows down and lets the chain catch up.
    const last = shown.at(-1) ?? 0;
    expect(last).toBeLessThan(50_000 + 600);
    expect(last - trusted(600_000)).toBeGreaterThanOrEqual(-1e-6);
  });

  it('follows the first chain reading either way while the world was never on screen', () => {
    const clock = new SmoothClock();
    // The browser clock first, then the chain, an hour behind it, under the loading screen.
    expect(clock.read({ nowMs: 0, trusted: 10_000, unseen: true })).toBe(10_000);
    expect(clock.read({ nowMs: 500, trusted: 10_000.5 - 3_600, unseen: true })).toBeCloseTo(
      10_000.5 - 3_600,
      6,
    );
    // Once seen, it never goes back again.
    clock.read({ nowMs: 1_000, trusted: 10_001 - 3_600, unseen: false });
    const before = clock.state().shown;
    expect(clock.read({ nowMs: 1_016, trusted: 10_001 - 7_200, unseen: true })).toBeGreaterThan(
      before,
    );
  });

  it('reads the same time twice in one frame and never runs back on an older frame time', () => {
    const clock = seenClock(1_000, 10);
    const a = clock.read({ nowMs: 2_000, trusted: 11, unseen: false });
    expect(clock.read({ nowMs: 2_000, trusted: 11, unseen: false })).toBe(a);
    expect(clock.read({ nowMs: 1_500, trusted: 10.5, unseen: false })).toBe(a);
  });

  it('starts over after a reset', () => {
    const clock = seenClock(0, 100);
    clock.reset();
    expect(clock.read({ nowMs: 10, trusted: 5, unseen: false })).toBe(5);
  });

  it('keeps the weather continuous across a slot boundary and a slew', () => {
    const start = WEATHER_SLOT_SECONDS * 7 - 30;
    const clock = seenClock(0, start);
    const trusted = (nowMs: number): number => start + nowMs / 1_000 + (nowMs > 5_000 ? 15 : 0);
    const shown = run(clock, FRAME_MS, 120, trusted);
    const mix: WeatherMix = { overcast: 0, rain: 0 };
    let previous = weatherMixAt(shown[0] ?? start, { overcast: 0, rain: 0 });
    for (const seconds of shown) {
      weatherMixAt(seconds, mix);
      // The blend takes a minute: no frame changes the sky by more than a few percent.
      expect(Math.abs(mix.overcast - previous.overcast)).toBeLessThan(0.03);
      expect(Math.abs(mix.rain - previous.rain)).toBeLessThan(0.03);
      previous = { ...mix };
    }
  });
});
