import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import * as gameData from '@deeppull/game-data';

import { readGenerationManifest, slugify } from './catalog.ts';
import {
  planCosmeticTextures,
  runCosmeticTextures,
  type CosmeticBase,
} from './cosmetics/cosmetic-textures.ts';
import { loadPipelineEnv } from './env.ts';
import { buildMapping } from './mapping.ts';
import { parseCommand } from './options.ts';
import { REPO_ROOT, displayPath } from './paths.ts';
import { detectToktx, runCommand } from './textures.ts';
import { listModelSlots, readWebManifest } from './web-manifest.ts';

/**
 * `pnpm --filter @deeppull/asset-pipeline cosmetics [-- options]`: the cosmetic texture step
 * alone (`cosmetics/cosmetic-textures.ts`), with the options of the full build (`--source`,
 * `--out`, `--toktx`, `--force`). It encodes the paint finishes per vehicle, the magnet skins per
 * magnet, and the sticker sheet, and rewrites
 * `apps/web/src/assets/cosmetic-textures.generated.json`; nothing else is touched.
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
    console.error(`Cosmetic textures need KTX2: ${detection.reason}.`);
    return 1;
  }
  const assets = await readGenerationManifest(options.generationManifest);
  const webManifest = await readWebManifest(options.webManifest);
  const slots = listModelSlots(webManifest, gameData);
  const mapping = buildMapping(assets, slots, gameData, webManifest.wearableCategories);
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
  const baseOf = (slot: string): CosmeticBase | undefined => {
    const assetId = mapping.sourceOfSlot.get(slot);
    const asset = assetId === undefined ? undefined : assetsById.get(assetId);
    return asset === undefined ? undefined : { slot, folder: asset.slug };
  };
  const vehicles = gameData.VEHICLES.flatMap((vehicle) => baseOf(slugify(vehicle.name)) ?? []);
  const magnets = slots
    .filter((slot) => /^magnet-class-\d-level-\d$/.test(slot.id))
    .flatMap((slot) => baseOf(slot.id) ?? []);
  const plan = planCosmeticTextures({
    source: options.source,
    cosmetics: gameData.COSMETICS,
    vehicles,
    magnets,
    exists: existsSync,
    topBaseFolder: (folder) => {
      const report = path.join(options.source, 'cosmetics', folder, 'report.json');
      if (!existsSync(report)) return undefined;
      const parsed = JSON.parse(readFileSync(report, 'utf8')) as {
        base_model?: { folder?: unknown };
      };
      const base = parsed.base_model?.folder;
      return typeof base === 'string' ? path.posix.basename(base) : undefined;
    },
  });
  for (const entry of plan.missing) console.log(`Missing ${entry.id}: ${entry.reason}`);
  try {
    const file = await runCosmeticTextures(
      {
        out: options.out,
        generated: path.join(
          REPO_ROOT,
          'apps',
          'web',
          'src',
          'assets',
          'cosmetic-textures.generated.json',
        ),
        toktx: detection.toktx,
        runner: runCommand,
        force: options.force,
        log: (line) => {
          console.log(line);
        },
      },
      plan,
    );
    console.log(
      `${file.paints.length} paint sets, ${file.skins.length} skin sets, and ${file.stickers === undefined ? 'no' : 'the'} sticker sheet in ${displayPath(path.join(options.out, 'cosmetics'), REPO_ROOT)}.`,
    );
    return plan.missing.length === 0 ? 0 : 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

process.exitCode = await main();
