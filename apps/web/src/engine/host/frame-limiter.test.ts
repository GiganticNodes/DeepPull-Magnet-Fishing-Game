import type { AppBase } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { FrameLimiter, limitFrames } from './frame-limiter.ts';

/** A small seeded generator, so the jitter of a run is the same every time. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16_807) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

interface Run {
  /** Frames drawn per second over the run. */
  readonly fps: number;
  /** How many refreshes lay between drawn frames, and how often. */
  readonly gaps: ReadonlyMap<number, number>;
}

/**
 * Feeds `limiter` the refreshes of a screen at `hz` for `seconds`, each timestamp off by up to
 * `jitterMs` either way, and counts what it drew.
 */
function refreshes(limiter: FrameLimiter, hz: number, seconds = 60, jitterMs = 0.3): Run {
  const period = 1_000 / hz;
  // Refreshes keep their order: the jitter stays within a quarter of a refresh.
  const jitter = Math.min(jitterMs, period / 4);
  const random = seeded(7);
  const gaps = new Map<number, number>();
  let drawn = 0;
  let last: number | null = null;
  for (let index = 0; index * period < seconds * 1_000; index += 1) {
    const now = 1_000 + index * period + (random() - 0.5) * 2 * jitter;
    if (!limiter.admit(now)) continue;
    drawn += 1;
    if (last !== null) {
      const gap = Math.round((now - last) / period);
      gaps.set(gap, (gaps.get(gap) ?? 0) + 1);
    }
    last = now;
  }
  return { fps: drawn / seconds, gaps };
}

describe('the frame limiter', () => {
  it('draws every refresh of a 60 Hz screen, slightly slow, exact, or slightly fast', () => {
    for (const hz of [59.94, 60, 60.05]) {
      for (const jitter of [0.3, 1.5]) {
        const run = refreshes(new FrameLimiter(60), hz, 60, jitter);
        // Never a skipped refresh: a 60 Hz screen never drops to 30.
        expect([...run.gaps.keys()], `${hz} Hz, jitter ${jitter} ms`).toEqual([1]);
      }
    }
  });

  it('holds 120, 144, 165, 240, and 360 Hz screens at 60 fps', () => {
    for (const hz of [75, 90, 120, 144, 165, 240, 360]) {
      for (const jitter of [0.3, 1.5]) {
        const { fps } = refreshes(new FrameLimiter(60), hz, 60, jitter);
        expect(fps, `${hz} Hz, jitter ${jitter} ms`).toBeGreaterThan(59.5);
        expect(fps, `${hz} Hz, jitter ${jitter} ms`).toBeLessThanOrEqual(60.5);
      }
    }
  });

  it('draws every second refresh of a 120 Hz screen, evenly', () => {
    const run = refreshes(new FrameLimiter(60), 120);
    expect([...run.gaps.keys()]).toEqual([2]);
  });

  it('holds a cap of 30 on 60 and 144 Hz screens', () => {
    expect([...refreshes(new FrameLimiter(30), 60).gaps.keys()]).toEqual([2]);
    const fast = refreshes(new FrameLimiter(30), 144).fps;
    expect(fast).toBeGreaterThan(29.5);
    expect(fast).toBeLessThanOrEqual(30.5);
  });

  it('draws every refresh when unlimited', () => {
    for (const cap of [null, 0, -5, Number.POSITIVE_INFINITY, Number.NaN]) {
      const limiter = new FrameLimiter(cap);
      expect(limiter.maxFps).toBeNull();
      expect(refreshes(limiter, 240, 5).fps).toBeCloseTo(240, 0);
    }
  });

  it('never catches up with a burst after a slow frame or a hidden tab', () => {
    const limiter = new FrameLimiter(60);
    const period = 1_000 / 144;
    expect(limiter.admit(0)).toBe(true);
    // The tab was hidden for two seconds: the first refresh back is drawn, then the cap holds.
    let drawn = 0;
    for (let index = 0; index < 144; index += 1) {
      if (limiter.admit(2_000 + index * period)) drawn += 1;
    }
    expect(drawn).toBeGreaterThanOrEqual(59);
    expect(drawn).toBeLessThanOrEqual(61);
  });

  it('starts over when the cap changes', () => {
    const limiter = new FrameLimiter(60);
    expect(limiter.admit(0)).toBe(true);
    expect(limiter.admit(4)).toBe(false);
    limiter.setMaxFps(null);
    expect(limiter.maxFps).toBeNull();
    expect(limiter.admit(5)).toBe(true);
    expect(limiter.admit(6)).toBe(true);
    limiter.setMaxFps(30);
    expect(limiter.maxFps).toBe(30);
    expect(limiter.admit(7)).toBe(true);
    expect(limiter.admit(24)).toBe(false);
    expect(limiter.admit(41)).toBe(true);
  });
});

/**
 * A stand-in for PlayCanvas's application loop: `tick` takes the time since the tick before as
 * its delta, as `AppBase.tick` does with `_time`, and the browser's refreshes call whatever
 * `tick` the application holds when it asks for the next one.
 */
function fakeApp() {
  const state = { requests: 0, updates: 0, deltaSum: 0, last: null as number | null };
  const app = {
    tick: (timestamp?: number) => {
      const now = timestamp ?? 0;
      state.deltaSum += now - (state.last ?? now);
      state.last = now;
      state.updates += 1;
      app.requestAnimationFrame();
    },
    requestAnimationFrame: () => {
      state.requests += 1;
    },
  };
  return { app, state };
}

describe('limitFrames', () => {
  it('skips refreshes before the application updates, so the drawn deltas add up to real time', () => {
    const { app, state } = fakeApp();
    const restore = limitFrames(app as unknown as AppBase, new FrameLimiter(60));
    const period = 1_000 / 144;
    const seconds = 10;
    for (let index = 0; index * period <= seconds * 1_000; index += 1) {
      app.tick(index * period);
    }
    // About 60 updates a second, every refresh asked for the next, and the deltas of the drawn
    // frames cover the whole run: nothing sped up or slowed down.
    expect(state.updates).toBeGreaterThanOrEqual(seconds * 60 - 2);
    expect(state.updates).toBeLessThanOrEqual(seconds * 60 + 2);
    expect(state.requests).toBe(Math.floor((seconds * 1_000) / period) + 1);
    expect(state.deltaSum).toBeGreaterThan(seconds * 1_000 - 2 * period * 3);
    expect(state.deltaSum).toBeLessThanOrEqual(seconds * 1_000);

    restore();
    const before = state.updates;
    app.tick(seconds * 1_000 + 1);
    app.tick(seconds * 1_000 + 2);
    expect(state.updates).toBe(before + 2);
  });

  it('lets the cap change while it runs', () => {
    const { app, state } = fakeApp();
    const limiter = new FrameLimiter(60);
    limitFrames(app as unknown as AppBase, limiter);
    const period = 1_000 / 240;
    for (let index = 0; index < 240; index += 1) app.tick(index * period);
    expect(state.updates).toBeLessThanOrEqual(61);
    limiter.setMaxFps(null);
    const capped = state.updates;
    for (let index = 240; index < 480; index += 1) app.tick(index * period);
    expect(state.updates - capped).toBe(240);
  });
});
