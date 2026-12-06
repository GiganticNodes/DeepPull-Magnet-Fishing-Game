import path from 'node:path';
import process from 'node:process';

import { loadPipelineEnv } from './env.ts';
import { runGroundTextures, runPavingTextures } from './ground/ground-textures.ts';
import { parseCommand } from './options.ts';
import { REPO_ROOT, displayPath } from './paths.ts';
import { detectToktx, runCommand } from './textures.ts';

/**
 * `pnpm --filter @deeppull/asset-pipeline ground [-- options]`: the ground texture step alone
 * (`ground/ground-textures.ts`), with the options of the full build (`--source`, `--out`,
 * `--toktx`, `--force`). It encodes the terrain's tiling texture sets and the paving sets and
 * rewrites `apps/web/src/assets/ground-textures.generated.json` and
 * `paving-textures.generated.json`; nothing else is touched.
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
  const { options } = command;
  const detection = await detectToktx(options.toktx, process.env, runCommand);
  if (!detection.available) {
    console.error(`Ground textures need KTX2: ${detection.reason}.`);
    return 1;
  }
  const generatedFile = (name: string) =>
    path.join(REPO_ROOT, 'apps', 'web', 'src', 'assets', name);
  const context = {
    sources: path.join(options.source, '_textures', 'ground'),
    out: options.out,
    toktx: detection.toktx,
    runner: runCommand,
    force: options.force,
    log: (line: string) => {
      console.log(line);
    },
  };
  try {
    const ground = await runGroundTextures({
      ...context,
      generated: generatedFile('ground-textures.generated.json'),
    });
    const paving = await runPavingTextures({
      ...context,
      generated: generatedFile('paving-textures.generated.json'),
    });
    console.log(
      `${ground.layers.length} ground layers and ${paving.layers.length} paving sets in ${displayPath(path.join(options.out, 'ground'), REPO_ROOT)}.`,
    );
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

process.exitCode = await main();
