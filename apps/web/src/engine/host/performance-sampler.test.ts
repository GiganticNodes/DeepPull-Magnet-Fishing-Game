import { describe, expect, it } from 'vitest';

import { PerformanceSampler, type PerformanceEvent } from './performance-sampler.ts';

/** Feeds frames at a steady rate for `seconds`; returns every event and the time reached. */
function run(
  sampler: PerformanceSampler,
  fps: number,
  seconds: number,
  start = 0,
): { readonly events: PerformanceEvent[]; readonly end: number } {
  const events: PerformanceEvent[] = [];
  const interval = 1_000 / fps;
  let now = start;
  for (; now < start + seconds * 1_000; now += interval) events.push(...sampler.sample(now));
  return { events, end: now };
}

describe('PerformanceSampler', () => {
  // At 20 fps a window of 250 ms holds six frames, 300 ms apart from the next window's first.
  it('decides nothing before ten windows of 250 ms', () => {
    const sampler = new PerformanceSampler();
    expect(run(sampler, 20, 2).events).toEqual([]);
    expect(sampler.fps).toBeGreaterThan(0);
  });

  it('declines when slow frames fill the windows, and inclines when fast ones do', () => {
    const slow = new PerformanceSampler();
    expect(run(slow, 20, 3).events).toEqual(['decline']);
    const fast = new PerformanceSampler();
    expect(run(fast, 60, 3).events).toEqual(['incline']);
  });

  it('raises its bounds on a fast screen, so 70 fps is not enough there', () => {
    const sampler = new PerformanceSampler();
    run(sampler, 144, 3);
    const { events } = run(sampler, 70, 3, 10_000);
    expect(events).toEqual([]);
  });

  it('falls back once after too many flips and then stays quiet', () => {
    const sampler = new PerformanceSampler({ flipflops: 1 });
    const first = run(sampler, 20, 3);
    expect(first.events).toEqual(['decline']);
    const second = run(sampler, 20, 3, first.end);
    expect(second.events).toEqual(['decline', 'fallback']);
    expect(sampler.fallback).toBe(true);
    expect(run(sampler, 20, 5, second.end).events).toEqual([]);
  });
});
