import path from 'node:path';

/** The repository root: this file lives in `tools/asset-pipeline/src/`. */
export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

/** The root of this workspace. */
export const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

/** Default locations of the pipeline inputs and outputs (CLAUDE.md sections 2.2 and 10). */
export const DEFAULT_PATHS = {
  /** The Blender outputs: `<category>/<slug>/<slug>.glb` with `report.json` next to it. */
  source: path.join(REPO_ROOT, 'assets-src', 'asset for game'),
  /** Maps every asset id (A-001, C-192, ...) to its reference sheet and so to its folder. */
  generationManifest: path.join(REPO_ROOT, 'assets-src', 'reference', 'generation-manifest.json'),
  /** The model slots of the game, read as data and never imported. */
  webManifest: path.join(REPO_ROOT, 'apps', 'web', 'src', 'assets', 'manifest.ts'),
  /** The public asset folder of the game. */
  out: path.join(REPO_ROOT, 'apps', 'web', 'public', 'assets'),
  /** The generated list of model slots and locations that have a file. */
  available: path.join(
    REPO_ROOT,
    'apps',
    'web',
    'src',
    'assets',
    'available-models.generated.json',
  ),
  /** The output report with one entry per written file. */
  report: path.join(WORKSPACE_ROOT, 'asset-report.json'),
} as const;

/** The source category folder that holds the five fishing locations. */
export const LOCATION_SOURCE_CATEGORY = 'water-scenes';

/**
 * A path relative to the repository root with forward slashes, for reports and messages. The
 * report is committed, so it must read the same on Windows and Linux.
 */
export function displayPath(file: string, root: string = REPO_ROOT): string {
  const relative = path.relative(root, file);
  const shown = relative === '' || relative.startsWith('..') ? file : relative;
  return shown.split(path.sep).join('/');
}

/** The site URL of a file below the public asset folder (`/assets/...`). */
export function publicUrl(out: string, file: string): string {
  const relative = path.relative(out, file).split(path.sep).join('/');
  return `/assets/${relative}`;
}
