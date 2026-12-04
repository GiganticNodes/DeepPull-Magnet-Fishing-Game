import { useLayoutEffect, useMemo, useRef } from 'react';

import { useFrame } from './engine-context.ts';
import { PerformanceSampler, type PerformanceSamplerOptions } from './performance-sampler.ts';

export interface PerformanceMonitorProps extends PerformanceSamplerOptions {
  /** The frame rate recovered: raise the quality one step. */
  readonly onIncline?: () => void;
  /** The frame rate dropped: lower the quality one step. */
  readonly onDecline?: () => void;
  /** The rate flipped too often: stop adapting. */
  readonly onFallback?: () => void;
}

/** Runs before every other frame callback, as drei's monitor sampled before the scene's. */
const SAMPLE_PRIORITY = -2_000;

/**
 * drei's `PerformanceMonitor` on the engine's frame loop (ADR 0003): watches the frame rate and
 * calls back when it declines or recovers. The thresholds are `PerformanceSampler`'s.
 */
export function PerformanceMonitor({
  onIncline,
  onDecline,
  onFallback,
  iterations,
  ms,
  threshold,
  flipflops,
  bounds,
}: PerformanceMonitorProps) {
  const sampler = useMemo(
    () =>
      new PerformanceSampler({
        ...(iterations === undefined ? {} : { iterations }),
        ...(ms === undefined ? {} : { ms }),
        ...(threshold === undefined ? {} : { threshold }),
        ...(flipflops === undefined ? {} : { flipflops }),
        ...(bounds === undefined ? {} : { bounds }),
      }),
    [iterations, ms, threshold, flipflops, bounds],
  );
  const handlers = useRef({ onIncline, onDecline, onFallback });
  useLayoutEffect(() => {
    handlers.current = { onIncline, onDecline, onFallback };
  });

  useFrame(() => {
    for (const event of sampler.sample(performance.now())) {
      if (event === 'incline') handlers.current.onIncline?.();
      else if (event === 'decline') handlers.current.onDecline?.();
      else handlers.current.onFallback?.();
    }
  }, SAMPLE_PRIORITY);

  return null;
}
