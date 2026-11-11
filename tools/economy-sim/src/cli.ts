/**
 * Economy simulator entry point.
 *
 *   node src/cli.ts [players] [--seed <number>] [--detector <0 to 3>] [--stages]
 *
 * Without arguments it simulates 500 players with the seed of the Python
 * reference and prints the progression percentiles of PRD section 9.2.
 * `--stages` prints the per cast table of PRD section 9.3 instead.
 */
import process from 'node:process';

import { ZONES, lakeById, magnetCapacityGrams } from '@deeppull/game-data';

import { PRD_STAGES, castOutcome, fishingIncomePerMinute } from './analytics.ts';
import { formatReport, summarize } from './report.ts';
import { runSimulation, type DetectorOption } from './simulator.ts';

const USAGE = 'Usage: node src/cli.ts [players] [--seed <number>] [--detector <0 to 3>] [--stages]';

interface Options {
  players: number;
  seed: number;
  detectorLevel: DetectorOption;
  stages: boolean;
}

function parseWholeNumber(text: string | undefined, name: string): number {
  if (text === undefined || !/^\d+$/.test(text)) {
    throw new Error(`${name} must be a whole number, got: ${text ?? 'nothing'}`);
  }
  return Number(text);
}

function parseArguments(argv: readonly string[]): Options {
  const options: Options = { players: 500, seed: 20_261_111, detectorLevel: 0, stages: false };
  let playersGiven = false;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === undefined) continue;

    if (argument === '--stages') {
      options.stages = true;
    } else if (argument === '--seed') {
      index += 1;
      options.seed = parseWholeNumber(argv[index], '--seed');
    } else if (argument === '--detector') {
      index += 1;
      const level = parseWholeNumber(argv[index], '--detector');
      if (level !== 0 && level !== 1 && level !== 2 && level !== 3) {
        throw new Error(`--detector must be 0, 1, 2, or 3, got: ${level}`);
      }
      options.detectorLevel = level;
    } else if (!argument.startsWith('--') && !playersGiven) {
      const players = parseWholeNumber(argument, 'The player count');
      if (players <= 0) {
        throw new Error('The player count must be at least 1.');
      }
      options.players = players;
      playersGiven = true;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  return options;
}

function stagesTable(): string {
  const percent = (chance: number): string => `${(chance * 100).toFixed(0)}%`.padStart(7);
  const lines = [
    'per cast outcome on a fresh cell, before cargo limits (PRD section 9.3)',
    `${'stage'.padEnd(22)} ${'lake and zone'.padEnd(22)}  empty  stuck hazard caught  coins per cast`,
  ];
  for (const stage of PRD_STAGES) {
    const outcome = castOutcome(
      stage.lakeId,
      stage.zone,
      magnetCapacityGrams(stage.toolClass, stage.level),
    );
    const place = `${lakeById(stage.lakeId).name}, ${ZONES[stage.zone].name}`;
    lines.push(
      `${stage.label.padEnd(22)} ${place.padEnd(22)}${percent(outcome.empty)}${percent(outcome.stuck)}` +
        `${percent(outcome.hazard)}${percent(outcome.caught)}  ${outcome.coins.toFixed(1).padStart(14)}`,
    );
  }
  return lines.join('\n');
}

function main(argv: readonly string[]): number {
  let options: Options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return 1;
  }

  if (options.stages) {
    console.log(stagesTable());
    return 0;
  }

  const runs = runSimulation({
    players: options.players,
    seed: options.seed,
    detectorLevel: options.detectorLevel,
  });
  let report: string;
  try {
    report = formatReport(summarize(runs), options.detectorLevel);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
  console.log(report);
  console.log(
    'fishing income, coins per minute at the lake: ' +
      `start ${fishingIncomePerMinute(1, 1, magnetCapacityGrams(1, 1), 1).toFixed(1)} | ` +
      `end ${fishingIncomePerMinute(4, 4, magnetCapacityGrams(4, 3), 3).toFixed(1)}`,
  );
  return 0;
}

process.exitCode = main(process.argv.slice(2));
