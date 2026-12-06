import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

import * as gameData from '@deeppull/game-data';

import { loadPipelineEnv } from '../env.ts';
import { DEFAULT_PATHS, REPO_ROOT, WORKSPACE_ROOT } from '../paths.ts';
import { runIcons, type IconOptions } from './run.ts';

export const ICONS_HELP = `Deep Pull UI thumbnails

Usage: pnpm --filter @deeppull/asset-pipeline icons [-- options]

Renders a thumbnail of every vehicle, magnet, cable, tool, catch item, container, hazard,
container content, wearable cosmetic, paint finish, magnet skin, sticker, animal, and lake in
Blender (transparent studio pictures, lakes under a sky), as WebP at 2x and 1x density, into
apps/web/public/assets/icons/, and lists them in apps/web/src/assets/icons.generated.json.
Only icons whose inputs changed are drawn again.

Options:
  --source <dir>               Blender outputs (default: assets-src/asset for game)
  --generation-manifest <file> Asset id to folder map (default: assets-src/reference/generation-manifest.json)
  --web-manifest <file>        Model slots of the game (default: apps/web/src/assets/manifest.ts)
  --out <dir>                  Public asset folder (default: apps/web/public/assets)
  --manifest <file>            Generated icon list (default: apps/web/src/assets/icons.generated.json)
  --report <file>              Icon report (default: tools/asset-pipeline/icon-report.json)
  --blender <file>             Blender executable (default: BLENDER_PATH, the newest install, PATH)
  --only <ids>                 Comma separated icon ids to draw again
  --force                      Draw every icon again
  --dry-run                    Plan only; write nothing
  -h, --help                   Show this help
`;

export type IconCommand =
  | { readonly kind: 'run'; readonly options: IconOptions }
  | { readonly kind: 'help' }
  | { readonly kind: 'error'; readonly message: string };

export function parseIconCommand(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  cwd: string,
): IconCommand {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv[0] === '--' ? argv.slice(1) : [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        source: { type: 'string' },
        'generation-manifest': { type: 'string' },
        'web-manifest': { type: 'string' },
        out: { type: 'string' },
        manifest: { type: 'string' },
        report: { type: 'string' },
        blender: { type: 'string' },
        only: { type: 'string' },
        force: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    }));
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message : String(error) };
  }
  if (values.help === true) return { kind: 'help' };
  const base = env.INIT_CWD !== undefined && env.INIT_CWD !== '' ? env.INIT_CWD : cwd;
  const resolve = (value: string | undefined, fallback: string) =>
    value === undefined || value.trim() === '' ? fallback : path.resolve(base, value);
  const only = values.only
    ?.split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
  return {
    kind: 'run',
    options: {
      source: resolve(values.source, DEFAULT_PATHS.source),
      generationManifest: resolve(values['generation-manifest'], DEFAULT_PATHS.generationManifest),
      webManifest: resolve(values['web-manifest'], DEFAULT_PATHS.webManifest),
      out: resolve(values.out, DEFAULT_PATHS.out),
      manifest: resolve(
        values.manifest,
        path.join(REPO_ROOT, 'apps', 'web', 'src', 'assets', 'icons.generated.json'),
      ),
      report: resolve(values.report, path.join(WORKSPACE_ROOT, 'icon-report.json')),
      blender: values.blender === undefined ? undefined : path.resolve(base, values.blender),
      force: values.force === true,
      only: only === undefined || only.length === 0 ? undefined : only,
      dryRun: values['dry-run'] === true,
    },
  };
}

async function main(): Promise<number> {
  loadPipelineEnv();
  const command = parseIconCommand(process.argv.slice(2), process.env, process.cwd());
  if (command.kind === 'help') {
    console.log(ICONS_HELP);
    return 0;
  }
  if (command.kind === 'error') {
    console.error(`${command.message}\nRun with --help for the options.`);
    return 2;
  }
  return runIcons(command.options, gameData, process.env);
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = await main();
}
