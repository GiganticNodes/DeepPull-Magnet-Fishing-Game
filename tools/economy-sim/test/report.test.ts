import { describe, expect, it } from 'vitest';

import {
  formatDuration,
  formatReport,
  median,
  ninetiethPercentile,
  summarize,
  tenthPercentile,
} from '../src/report.ts';
import { STEP_COUNT, type PlayerRun } from '../src/simulator.ts';

const oneToTwenty = Array.from({ length: 20 }, (_, index) => index + 1);

/** A finished run that reaches step `i` at `(i + 1) * stepSeconds`. */
function finishedRun(stepSeconds: number, overrides: Partial<PlayerRun> = {}): PlayerRun {
  return {
    finished: true,
    reachedSeconds: Array.from({ length: STEP_COUNT }, (_, step) => (step + 1) * stepSeconds),
    casts: 100,
    opens: 10,
    trips: 5,
    sales: 5,
    scans: 0,
    fuelSpent: 40,
    coins: 0,
    results: { empty: 20, stuck: 10, hazard: 5, caught: 64, cargoFull: 1 },
    ...overrides,
  };
}

describe('percentiles', () => {
  it('takes the middle value of an odd list', () => {
    expect(median([3, 1, 2])).toBe(2);
  });

  it('averages the middle pair of an even list', () => {
    expect(median([1, 2, 3, 10])).toBe(2.5);
  });

  it('does not reorder the list it is given', () => {
    const values = [3, 1, 2];
    median(values);
    expect(values).toEqual([3, 1, 2]);
  });

  it('reads the 10th percentile like the reference: sorted[floor(n / 10)]', () => {
    expect(tenthPercentile([...oneToTwenty].reverse())).toBe(3);
  });

  it('reads the 90th percentile like the reference: sorted[floor(n * 9 / 10)]', () => {
    expect(ninetiethPercentile([...oneToTwenty].reverse())).toBe(19);
  });

  it('rejects an empty list', () => {
    expect(() => median([])).toThrow(RangeError);
    expect(() => tenthPercentile([])).toThrow(RangeError);
    expect(() => ninetiethPercentile([])).toThrow(RangeError);
  });
});

describe('formatDuration', () => {
  it('prints minutes below one hour', () => {
    expect(formatDuration(300)).toBe('5 min');
    expect(formatDuration(59)).toBe('0 min');
  });

  it('prints hours and two digit minutes from one hour on', () => {
    expect(formatDuration(3_725)).toBe('1 h 02 min');
    expect(formatDuration(17_875.9)).toBe('4 h 57 min');
  });
});

describe('summarize', () => {
  const runs = [finishedRun(60), finishedRun(120), finishedRun(180)];

  it('reports the median, 10th, and 90th percentile of every step', () => {
    const summary = summarize(runs);
    expect(summary.steps).toHaveLength(13);
    expect(summary.steps[0]).toMatchObject({
      step: 1,
      label: 'Rope magnet level 2',
      price: 250,
      medianSeconds: 120,
      p10Seconds: 60,
      p90Seconds: 180,
    });
    expect(summary.steps[12]).toMatchObject({ label: 'Electromagnet level 3', price: 22_000 });
  });

  it('summarizes only the players who finished and reports how many did', () => {
    const unfinished = finishedRun(1, { finished: false, reachedSeconds: [10, 20] });
    const summary = summarize([...runs, unfinished]);
    expect(summary.players).toBe(4);
    expect(summary.finished).toBe(3);
    expect(summary.steps[0]?.medianSeconds).toBe(120);
  });

  it('counts transactions as casts, opens, sales, two legs per trip, two calls per purchase', () => {
    expect(summarize(runs).medianTransactions).toBe(100 + 10 + 5 + 2 * 5 + 2 * 13);
  });

  it('shares the outcomes over all casts of the finished players', () => {
    expect(summarize(runs).outcomeShare).toEqual({
      empty: 0.2,
      stuck: 0.1,
      hazard: 0.05,
      caught: 0.64,
      cargoFull: 0.01,
    });
  });

  it('rejects a simulation in which nobody finished', () => {
    expect(() => summarize([finishedRun(1, { finished: false })])).toThrow(RangeError);
  });
});

describe('formatReport', () => {
  it('prints one line per step and the totals', () => {
    const report = formatReport(summarize([finishedRun(60), finishedRun(120), finishedRun(180)]));
    expect(report).toContain('players=3 finished=3');
    expect(report).toContain('Rope magnet level 2');
    expect(report).toContain('Electromagnet level 3');
    expect(report).toContain('median casts 100');
    expect(report.split('\n').filter((line) => /^\s*\d+ /.test(line))).toHaveLength(13);
  });
});
