import { CAST_CYCLE_TARGET_SECONDS, forClass } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { median } from '../src/report.ts';
import { STEP_COUNT, runSimulation, type CastResult, type PlayerRun } from '../src/simulator.ts';

/**
 * Numbers of tools/economy-sim/reference/economy_sim_reference.py, captured on
 * December 7, 2026, after every lake opened without a permit and the permit coins moved into the
 * vehicles (ADR 0014), the cell cooldown gave way to drifters (ADR 0015), the cable came to
 * reach by distance from where the player stands (ADR 0016), and the early game became
 * rewarding: richer odds, heavy things deeper, beginner luck, and higher values and prices
 * (ADR 0017). Recaptured on December 8, 2026, when every tool class got the 8 s cast interval
 * and the 20 s cast cycle (ADR 0020). Times are seconds.
 */
const REFERENCE = {
  /** 500 players, seed 20261111: the run behind PRD section 9.2. */
  prdRunFinalMedian: 13_403.6,
  /** 4,000 players, seed 7: the same policy with less sampling noise. */
  stepMedians: [
    245.2, 550.4, 955.6, 2_856.4, 3_562.4, 4_303.2, 4_974.8, 6_281.2, 7_437.2, 8_420.2, 10_320.4,
    11_533.2, 13_300.2,
  ],
  casts: 353,
  opens: 55,
  trips: 25,
  fuel: 5_274,
  share: { empty: 0.1032, stuck: 0.1438, hazard: 0.0402, caught: 0.6907, cargoFull: 0.0221 },
  /** Share of the baseline time saved with detector levels 1, 2, 3 (500 players each). */
  detectorSpeedup: [0.057, 0.082, 0.099],
} as const;

const RESULTS: readonly CastResult[] = ['empty', 'stuck', 'hazard', 'caught', 'cargoFull'];

const stepMedian = (runs: readonly PlayerRun[], step: number): number =>
  median(runs.map((run) => run.reachedSeconds[step] ?? Number.NaN));

const finalMedian = (runs: readonly PlayerRun[]): number => stepMedian(runs, STEP_COUNT - 1);

const relativeError = (value: number, reference: number): number => Math.abs(value / reference - 1);

/**
 * A step median moves in whole cast cycles. The first step takes about 12 rope casts, so one
 * cycle alone is 8% of it: the step check grants one rope cycle before it applies the 5%.
 */
const ROPE_CYCLE_SECONDS = forClass(CAST_CYCLE_TARGET_SECONDS, 1);

const stepError = (value: number, reference: number): number =>
  Math.max(0, Math.abs(value - reference) - ROPE_CYCLE_SECONDS) / reference;

const baseline = runSimulation({ players: 2_000, seed: 20_261_111 });

describe('baseline run', () => {
  it('lets every player finish the 13 steps', () => {
    expect(STEP_COUNT).toBe(13);
    expect(baseline).toHaveLength(2_000);
    expect(baseline.every((run) => run.finished && run.reachedSeconds.length === 13)).toBe(true);
  });

  it('buys the steps in order, never earlier than the step before', () => {
    for (const run of baseline) {
      for (let step = 1; step < run.reachedSeconds.length; step += 1) {
        expect(run.reachedSeconds[step]).toBeGreaterThanOrEqual(run.reachedSeconds[step - 1] ?? 0);
      }
    }
  });

  it('never leaves a player with negative coins', () => {
    expect(Math.min(...baseline.map((run) => run.coins))).toBeGreaterThanOrEqual(0);
  });

  it('records one result for every cast', () => {
    for (const run of baseline) {
      expect(RESULTS.reduce((total, result) => total + run.results[result], 0)).toBe(run.casts);
    }
  });

  it('sells once per round trip', () => {
    expect(baseline.every((run) => run.sales === run.trips)).toBe(true);
  });

  it('repeats exactly for the same seed', () => {
    expect(runSimulation({ players: 25, seed: 5 })).toEqual(
      runSimulation({ players: 25, seed: 5 }),
    );
  });

  it('differs for another seed', () => {
    expect(runSimulation({ players: 25, seed: 5 })).not.toEqual(
      runSimulation({ players: 25, seed: 6 }),
    );
  });

  it('does not depend on how many players follow', () => {
    const [first] = runSimulation({ players: 1, seed: 9 });
    expect(runSimulation({ players: 10, seed: 9 })[0]).toEqual(first);
  });
});

describe('agreement with the Python reference', () => {
  it('reaches every step within 5 percent of the reference median, give or take one cast', () => {
    const errors = REFERENCE.stepMedians.map((reference, step) =>
      stepError(stepMedian(baseline, step), reference),
    );
    expect(
      Math.max(...errors),
      `relative errors per step: ${errors.map((error) => (error * 100).toFixed(1)).join(', ')}`,
    ).toBeLessThanOrEqual(0.05);
  });

  it('finishes within 5 percent of the PRD median of 3 h 43 min', () => {
    expect(relativeError(finalMedian(baseline), REFERENCE.prdRunFinalMedian)).toBeLessThanOrEqual(
      0.05,
    );
  });

  it('matches median casts, container opens, round trips, and fuel within 5 percent', () => {
    expect(
      relativeError(median(baseline.map((run) => run.casts)), REFERENCE.casts),
    ).toBeLessThanOrEqual(0.05);
    expect(
      relativeError(median(baseline.map((run) => run.opens)), REFERENCE.opens),
    ).toBeLessThanOrEqual(0.05);
    expect(
      relativeError(median(baseline.map((run) => run.trips)), REFERENCE.trips),
    ).toBeLessThanOrEqual(0.05);
    expect(
      relativeError(median(baseline.map((run) => run.fuelSpent)), REFERENCE.fuel),
    ).toBeLessThanOrEqual(0.05);
  });

  it('matches the outcome shares within one percentage point', () => {
    const totalCasts = baseline.reduce((total, run) => total + run.casts, 0);
    for (const result of RESULTS) {
      const share = baseline.reduce((total, run) => total + run.results[result], 0) / totalCasts;
      expect(Math.abs(share - REFERENCE.share[result]), result).toBeLessThanOrEqual(0.01);
    }
  });
});

describe('metal detector', () => {
  const withDetector = ([1, 2, 3] as const).map((detectorLevel) =>
    runSimulation({ players: 600, seed: 20_261_111, detectorLevel }),
  );
  const speedups = withDetector.map((runs) => 1 - finalMedian(runs) / finalMedian(baseline));

  it('lets every player finish with a detector', () => {
    expect(withDetector.every((runs) => runs.every((run) => run.finished))).toBe(true);
  });

  it('saves about 6, 8, and 10 percent of the time at levels 1, 2, 3', () => {
    speedups.forEach((speedup, index) => {
      expect(
        Math.abs(speedup - (REFERENCE.detectorSpeedup[index] ?? Number.NaN)),
        `level ${index + 1} saves ${(speedup * 100).toFixed(1)} percent`,
      ).toBeLessThanOrEqual(0.04);
    });
  });

  it('never saves less time with a higher level', () => {
    // Level 3 costs 18,000 coins (ADR 0017), so it saves about as much as level 2: the reference
    // gives 8.1 and 8.3 percent. The check allows half a percentage point of sampling noise.
    speedups.slice(1).forEach((speedup, index) => {
      expect(speedup, `level ${index + 2}`).toBeGreaterThanOrEqual(
        (speedups[index] ?? Number.NaN) - 0.005,
      );
    });
    expect(speedups[1] ?? Number.NaN).toBeGreaterThan(speedups[0] ?? Number.NaN);
  });

  it('scans only when a detector is owned', () => {
    expect(baseline.every((run) => run.scans === 0)).toBe(true);
    for (const runs of withDetector) {
      expect(median(runs.map((run) => run.scans))).toBeGreaterThan(0);
    }
  });
});
