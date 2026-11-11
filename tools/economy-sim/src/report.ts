import { MAIN_PROGRESSION, STARTING_COINS, shopItemBySku } from '@deeppull/game-data';

import { STEP_COUNT, type CastResult, type DetectorOption, type PlayerRun } from './simulator.ts';

function sortedCopy(values: readonly number[]): number[] {
  if (values.length === 0) {
    throw new RangeError('A percentile needs at least one value.');
  }
  return [...values].sort((a, b) => a - b);
}

function valueAt(values: readonly number[], index: number): number {
  const value = values[index];
  if (value === undefined) {
    throw new RangeError(`Index ${index} is outside a list of ${values.length} values.`);
  }
  return value;
}

/** The middle value, or the mean of the middle pair of an even list. */
export function median(values: readonly number[]): number {
  const sorted = sortedCopy(values);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? valueAt(sorted, middle)
    : (valueAt(sorted, middle - 1) + valueAt(sorted, middle)) / 2;
}

/** The reference definition: `sorted[floor(n / 10)]`. */
export function tenthPercentile(values: readonly number[]): number {
  const sorted = sortedCopy(values);
  return valueAt(sorted, Math.floor(sorted.length / 10));
}

/** The reference definition: `sorted[floor(n * 9 / 10)]`. */
export function ninetiethPercentile(values: readonly number[]): number {
  const sorted = sortedCopy(values);
  return valueAt(sorted, Math.floor((sorted.length * 9) / 10));
}

/** `5 min` below one hour, `4 h 57 min` from one hour on, like the tables of PRD section 9. */
export function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  return hours > 0 ? `${hours} h ${String(minutes).padStart(2, '0')} min` : `${minutes} min`;
}

export interface StepSummary {
  /** 1 based position in the main progression. */
  readonly step: number;
  readonly label: string;
  readonly price: number;
  readonly medianSeconds: number;
  readonly p10Seconds: number;
  readonly p90Seconds: number;
}

export interface SimulationSummary {
  readonly players: number;
  /** Players who bought every step before the time limit. Only they enter the statistics. */
  readonly finished: number;
  readonly mainPathTotal: number;
  readonly steps: readonly StepSummary[];
  readonly medianCasts: number;
  readonly medianOpens: number;
  readonly medianTrips: number;
  readonly medianFuel: number;
  readonly medianScans: number;
  /** Casts, opens, sales, two travel legs per trip, and two calls per purchase. */
  readonly medianTransactions: number;
  /** Share of each cast result over all casts of the finished players. */
  readonly outcomeShare: Readonly<Record<CastResult, number>>;
  /** Net coins per minute over the first three purchases, travel and selling included. */
  readonly netIncomeFirstThreeSteps: number;
  /** Net coins per minute while saving for the last purchase. */
  readonly netIncomeFinalStep: number;
}

const RESULTS: readonly CastResult[] = ['empty', 'stuck', 'hazard', 'caught', 'cargoFull'];

export function summarize(runs: readonly PlayerRun[]): SimulationSummary {
  const finished = runs.filter((run) => run.finished);
  if (finished.length === 0) {
    throw new RangeError('No player finished the main progression, so there is nothing to report.');
  }

  const reachedAt = (step: number): number[] =>
    finished.map((run) => valueAt(run.reachedSeconds, step));
  const prices = MAIN_PROGRESSION.map((sku) => shopItemBySku(sku).price);

  const steps = MAIN_PROGRESSION.map((sku, step): StepSummary => {
    const times = reachedAt(step);
    return {
      step: step + 1,
      label: shopItemBySku(sku).label,
      price: valueAt(prices, step),
      medianSeconds: median(times),
      p10Seconds: tenthPercentile(times),
      p90Seconds: ninetiethPercentile(times),
    };
  });

  const totalCasts = finished.reduce((total, run) => total + run.casts, 0);
  const share = (result: CastResult): number =>
    totalCasts === 0
      ? 0
      : finished.reduce((total, run) => total + run.results[result], 0) / totalCasts;

  const lastStep = STEP_COUNT - 1;
  const firstThreeCoins = prices.slice(0, 3).reduce((total, price) => total + price, 0);
  const finalStepSeconds = median(
    finished.map(
      (run) => valueAt(run.reachedSeconds, lastStep) - valueAt(run.reachedSeconds, lastStep - 1),
    ),
  );

  return {
    players: runs.length,
    finished: finished.length,
    mainPathTotal: prices.reduce((total, price) => total + price, 0),
    steps,
    medianCasts: median(finished.map((run) => run.casts)),
    medianOpens: median(finished.map((run) => run.opens)),
    medianTrips: median(finished.map((run) => run.trips)),
    medianFuel: median(finished.map((run) => run.fuelSpent)),
    medianScans: median(finished.map((run) => run.scans)),
    medianTransactions: median(
      finished.map((run) => run.casts + run.opens + run.sales + 2 * run.trips + 2 * STEP_COUNT),
    ),
    outcomeShare: {
      empty: share('empty'),
      stuck: share('stuck'),
      hazard: share('hazard'),
      caught: share('caught'),
      cargoFull: share('cargoFull'),
    },
    netIncomeFirstThreeSteps: (firstThreeCoins - STARTING_COINS) / (median(reachedAt(2)) / 60),
    netIncomeFinalStep: valueAt(prices, lastStep) / (finalStepSeconds / 60),
  };
}

const RESULT_LABELS: Readonly<Record<CastResult, string>> = {
  empty: 'empty',
  stuck: 'stuck',
  hazard: 'hazard',
  caught: 'caught',
  cargoFull: 'cargo full',
};

/** The progression report as text, one line per step followed by the totals. */
export function formatReport(
  summary: SimulationSummary,
  detectorLevel: DetectorOption = 0,
): string {
  const lines = [
    `players=${summary.players} finished=${summary.finished} detector level=${detectorLevel} ` +
      `main path total=${summary.mainPathTotal}`,
  ];
  for (const step of summary.steps) {
    lines.push(
      `${String(step.step).padStart(2)} ${step.label.padEnd(28)} ${String(step.price).padStart(6)}` +
        `  median ${formatDuration(step.medianSeconds).padStart(11)}` +
        `  p10 ${formatDuration(step.p10Seconds).padStart(11)}` +
        `  p90 ${formatDuration(step.p90Seconds).padStart(11)}`,
    );
  }
  lines.push(
    `median casts ${summary.medianCasts} | container opens ${summary.medianOpens} | ` +
      `round trips ${summary.medianTrips} | fuel coins ${summary.medianFuel} | scans ${summary.medianScans}`,
    'median transactions (casts + opens + sales + travel legs + two step purchases): ' +
      String(summary.medianTransactions),
    'outcome share over the whole run: ' +
      RESULTS.map(
        (result) => `${RESULT_LABELS[result]} ${summary.outcomeShare[result].toFixed(3)}`,
      ).join(', '),
    'net income, coins per minute including travel and selling: ' +
      `first three steps ${summary.netIncomeFirstThreeSteps.toFixed(1)} | ` +
      `final step ${summary.netIncomeFinalStep.toFixed(1)}`,
  );
  return lines.join('\n');
}
