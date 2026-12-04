import path from 'node:path';
import { parseArgs } from 'node:util';

import { DEFAULT_PATHS } from './paths.ts';

/**
 * How textures are written: `ktx2` requires KTX-Software's `toktx`, `png` keeps the baked PNG
 * textures, and `auto` writes KTX2 when `toktx` is found and PNG otherwise.
 */
export type TextureMode = 'auto' | 'png' | 'ktx2';

export const TEXTURE_MODES: readonly TextureMode[] = ['auto', 'png', 'ktx2'];

export interface PipelineOptions {
  readonly source: string;
  /** True when `--source` was given: a missing folder is then an error, not a quiet no-op. */
  readonly sourceExplicit: boolean;
  readonly generationManifest: string;
  readonly webManifest: string;
  readonly out: string;
  readonly available: string;
  readonly report: string;
  readonly textureMode: TextureMode;
  /** The `toktx` executable from `--toktx` or `TOKTX_PATH`; undefined means search PATH. */
  readonly toktx: string | undefined;
  /** Rebuild every file even when its source and the pipeline settings are unchanged. */
  readonly force: boolean;
  /** Map and validate only: print what would be written and write nothing. */
  readonly dryRun: boolean;
}

export type ParsedCommand =
  | { readonly kind: 'run'; readonly options: PipelineOptions }
  | { readonly kind: 'help'; readonly text: string }
  | { readonly kind: 'error'; readonly message: string };

export const HELP_TEXT = `Deep Pull asset pipeline

Usage: pnpm --filter @deeppull/asset-pipeline build [-- options]

Compresses every Blender GLB that maps to a model slot of apps/web/src/assets/manifest.ts, the
parts the fishing locations place, and the five location grounds with their layouts (glTF
Transform with Meshopt; KTX2 textures when KTX-Software toktx is available).

Options:
  --source <dir>               Blender outputs (default: assets-src/asset for game)
  --generation-manifest <file> Asset id to folder map (default: assets-src/reference/generation-manifest.json)
  --web-manifest <file>        Model slots of the game (default: apps/web/src/assets/manifest.ts)
  --out <dir>                  Public asset folder (default: apps/web/public/assets)
  --available <file>           Generated list of slots with a file
                               (default: apps/web/src/assets/available-models.generated.json)
  --report <file>              Output report (default: tools/asset-pipeline/asset-report.json)
  --texture-mode <mode>        auto, png, or ktx2 (default: auto)
  --toktx <file>               toktx executable (default: TOKTX_PATH, then PATH)
  --force                      Rebuild every file, even when nothing changed
  --dry-run                    Map and validate only; write nothing
  -h, --help                   Show this help
`;

function isTextureMode(value: string): value is TextureMode {
  return (TEXTURE_MODES as readonly string[]).includes(value);
}

/**
 * Parses the command line. Relative paths resolve against the directory the command was started
 * from: pnpm runs the script inside the workspace but keeps the caller's folder in `INIT_CWD`.
 */
export function parseCommand(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  cwd: string,
): ParsedCommand {
  let parsed;
  try {
    parsed = parseArgs({
      // pnpm passes the `--` of `build -- --texture-mode ktx2` through: it ends nothing here.
      args: argv[0] === '--' ? argv.slice(1) : [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        source: { type: 'string' },
        'generation-manifest': { type: 'string' },
        'web-manifest': { type: 'string' },
        out: { type: 'string' },
        available: { type: 'string' },
        report: { type: 'string' },
        'texture-mode': { type: 'string' },
        toktx: { type: 'string' },
        force: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message : String(error) };
  }
  const { values } = parsed;
  if (values.help === true) return { kind: 'help', text: HELP_TEXT };

  const base = env.INIT_CWD !== undefined && env.INIT_CWD !== '' ? env.INIT_CWD : cwd;
  const resolve = (value: string | undefined, fallback: string): string => {
    if (value === undefined) return fallback;
    if (value.trim() === '') throw new RangeError('A path option was given an empty value.');
    return path.resolve(base, value);
  };

  const textureMode = values['texture-mode'] ?? 'auto';
  if (!isTextureMode(textureMode)) {
    return {
      kind: 'error',
      message: `Unknown --texture-mode "${textureMode}": use ${TEXTURE_MODES.join(', ')}.`,
    };
  }

  const toktxValue = values.toktx ?? env.TOKTX_PATH;
  try {
    return {
      kind: 'run',
      options: {
        source: resolve(values.source, DEFAULT_PATHS.source),
        sourceExplicit: values.source !== undefined,
        generationManifest: resolve(
          values['generation-manifest'],
          DEFAULT_PATHS.generationManifest,
        ),
        webManifest: resolve(values['web-manifest'], DEFAULT_PATHS.webManifest),
        out: resolve(values.out, DEFAULT_PATHS.out),
        available: resolve(values.available, DEFAULT_PATHS.available),
        report: resolve(values.report, DEFAULT_PATHS.report),
        textureMode,
        toktx:
          toktxValue === undefined || toktxValue.trim() === ''
            ? undefined
            : path.resolve(base, toktxValue),
        force: values.force === true,
        dryRun: values['dry-run'] === true,
      },
    };
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message : String(error) };
  }
}
