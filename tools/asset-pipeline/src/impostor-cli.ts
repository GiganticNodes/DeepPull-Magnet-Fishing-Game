import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

import * as gameData from '@deeppull/game-data';

import { readGenerationManifest } from './catalog.ts';
import { loadPipelineEnv } from './env.ts';
import { formatJson, writeIfChanged } from './files.ts';
import { runImpostors, type ImpostorJob } from './impostor/impostors.ts';
import { impostorLayoutOf } from './impostor/layout.ts';
import { buildMapping } from './mapping.ts';
import { parseCommand } from './options.ts';
import { REPO_ROOT, displayPath } from './paths.ts';
import { createIO } from './process-model.ts';
import type { PipelineReport } from './report.ts';
import { detectToktx, runCommand } from './textures.ts';
import { listModelSlots, readWebManifest } from './web-manifest.ts';

/**
 * `pnpm --filter @deeppull/asset-pipeline impostors [-- options]`: the impostor step alone
 * (`impostor/impostors.ts`), with the options of the full build. It bakes the impostors of the
 * manifest's `IMPOSTOR_MODELS` from their Blender exports and touches nothing else: the models,
 * the locations, and their report entries stay as the last full build left them; only the
 * `impostors` lists of the available models and of the report are rewritten. The full build
 * runs the same step, so either one reproduces the bakes.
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
  const shown = (file: string) => displayPath(file, REPO_ROOT);
  for (const file of [options.source, options.generationManifest]) {
    if (!existsSync(file)) {
      console.error(`Not found: ${shown(file)}.`);
      return 1;
    }
  }
  const detection = await detectToktx(options.toktx, process.env, runCommand);
  if (!detection.available) {
    console.error(`Impostors need KTX2 textures: ${detection.reason}.`);
    return 1;
  }
  const assets = await readGenerationManifest(options.generationManifest);
  const webManifest = await readWebManifest(options.webManifest);
  const mapping = buildMapping(
    assets,
    listModelSlots(webManifest, gameData),
    gameData,
    webManifest.wearableCategories,
  );
  const jobs: ImpostorJob[] = [];
  for (const slot of webManifest.impostorModels) {
    const asset = assets.find((each) => {
      const resolution = mapping.resolutions.get(each.id);
      return resolution?.kind === 'slot' && resolution.slot.id === slot;
    });
    const source =
      asset === undefined
        ? undefined
        : path.join(options.source, asset.category, asset.slug, `${asset.slug}.glb`);
    if (source === undefined || !existsSync(source)) {
      console.warn(`Warning: ${slot} has no exported GLB; it gets no impostor.`);
      continue;
    }
    jobs.push({ slot, source, layout: impostorLayoutOf(slot, webManifest.namedModels) });
  }

  let report: PipelineReport | undefined;
  try {
    report = JSON.parse(await readFile(options.report, 'utf8')) as PipelineReport;
  } catch {
    report = undefined;
  }
  const step = await runImpostors(jobs, {
    io: await createIO(),
    out: options.out,
    toktx: detection.toktx,
    runner: runCommand,
    previous: report?.impostors ?? [],
    force: options.force,
    shown,
    resolve: (output) => path.resolve(REPO_ROOT, output),
    log: (line) => {
      console.log(line);
    },
  });
  for (const error of step.errors) console.error(error);

  const slots = step.entries.map((entry) => entry.slot).sort();
  let available: Record<string, unknown>;
  try {
    available = JSON.parse(await readFile(options.available, 'utf8')) as Record<string, unknown>;
  } catch {
    available = { models: [], locations: [] };
  }
  await writeIfChanged(options.available, await formatJson({ ...available, impostors: slots }));
  if (report !== undefined) {
    const impostors = [...step.entries].sort((a, b) => a.slot.localeCompare(b.slot));
    await writeIfChanged(options.report, await formatJson({ ...report, impostors }));
  }
  console.log(
    `Impostors: ${slots.join(', ') || 'none'}; baked ${step.written}, removed ${step.removed.length}.`,
  );
  return step.errors.length > 0 ? 1 : 0;
}

process.exitCode = await main();
