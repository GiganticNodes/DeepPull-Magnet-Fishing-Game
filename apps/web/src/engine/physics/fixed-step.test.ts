import { describe, expect, it } from 'vitest';

import { FixedStepAccumulator, MAX_FRAME_SECONDS, PHYSICS_STEP_SECONDS } from './fixed-step.ts';

describe('FixedStepAccumulator', () => {
  it('steps once per whole step and keeps the rest', () => {
    const steps = new FixedStepAccumulator(0.01);
    expect(steps.advance(0.025)).toBe(2);
    expect(steps.accumulator).toBeCloseTo(0.005, 9);
    expect(steps.advance(0.006)).toBe(1);
    expect(steps.accumulator).toBeCloseTo(0.001, 9);
  });

  it('runs no step on a short frame and catches up on the next', () => {
    const steps = new FixedStepAccumulator();
    expect(steps.advance(PHYSICS_STEP_SECONDS / 2)).toBe(0);
    expect(steps.advance(PHYSICS_STEP_SECONDS / 2 + 1e-9)).toBe(1);
  });

  it('clamps long, negative, and missing frame times as @react-three/rapier did', () => {
    const steps = new FixedStepAccumulator(0.1);
    // A frame after a hidden tab: at most half a second, so five steps.
    expect(steps.advance(10)).toBe(Math.round(MAX_FRAME_SECONDS / 0.1));
    expect(steps.advance(-1)).toBe(0);
    expect(steps.advance(Number.NaN)).toBe(0);
    expect(steps.advance(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('interpolates by the share of a step waiting, unless paused or not interpolating', () => {
    const steps = new FixedStepAccumulator(0.1);
    steps.advance(0.125);
    expect(steps.alpha()).toBeCloseTo(0.25, 9);
    expect(steps.alpha(false)).toBe(1);
    expect(steps.alpha(true, true)).toBe(1);
    steps.reset();
    expect(steps.accumulator).toBe(0);
  });

  it('refuses a step that is not positive', () => {
    expect(() => new FixedStepAccumulator(0)).toThrow(RangeError);
  });
});
