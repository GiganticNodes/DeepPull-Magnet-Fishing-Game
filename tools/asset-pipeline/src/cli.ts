import process from 'node:process';

import * as gameData from '@deeppull/game-data';

import { runPipeline } from './build.ts';
import { loadPipelineEnv } from './env.ts';
import { parseCommand } from './options.ts';

/**
 * `pnpm --filter @deeppull/asset-pipeline build [-- options]`: see `--help`. Exit code 0 on
 * success, 1 when a file failed, 2 for a usage error.
 */
async function main(): Promise<number> {
  loadPipelineEnv();
  const command = parseCommand(process.argv.slice(2), process.env, process.cwd());
  if (command.kind === 'help') {
    console.log(command.text);
    return 0;
  }
  if (command.kind === 'error') {
    console.error(`${command.message}\nRun with --help for the options.`);
    return 2;
  }
  const { exitCode } = await runPipeline(command.options, { gameData, env: process.env });
  return exitCode;
}

process.exitCode = await main();
