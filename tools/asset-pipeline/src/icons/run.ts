import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

import { readGenerationManifest } from '../catalog.ts';
import { fileSha256, formatJson, sha256, writeIfChanged } from '../files.ts';
import { buildMapping } from '../mapping.ts';
import { displayPath, REPO_ROOT } from '../paths.ts';
import { listModelSlots, readWebManifest, type CatalogData } from '../web-manifest.ts';
import {
  ICON_QUALITY,
  ICON_SCALES,
  iconFile,
  jobInputs,
  jobSizes,
  planIcons,
  type IconGameData,
  type IconJob,
  type StickerCell,
} from './subjects.ts';
import { webpSize } from './webp.ts';

/** The Blender script that draws the models and the lakes. */
export const RENDER_SCRIPT = path.join(import.meta.dirname, 'render-icons.py');
/** The Blender script that draws the designs of a decal sheet (the stickers). */
export const DECAL_SCRIPT = path.join(import.meta.dirname, 'render-decals.py');

/**
 * The script that draws a job. Each kind of job keys on its own script, so a change to one
 * script draws only the pictures that script makes again.
 */
export function scriptOf(job: Pick<IconJob, 'kind'>): string {
  return job.kind === 'decal' ? DECAL_SCRIPT : RENDER_SCRIPT;
}

export interface IconOptions {
  readonly source: string;
  readonly generationManifest: string;
  readonly webManifest: string;
  /** The public asset folder; the pictures go to its `icons/` folder. */
  readonly out: string;
  /** The generated list the web reads (`apps/web/src/assets/icons.generated.json`). */
  readonly manifest: string;
  /** The pipeline's record of every picture: input hash, sizes, bytes. */
  readonly report: string;
  /** The Blender executable; undefined searches the usual places. */
  readonly blender: string | undefined;
  /** Draw every picture again, even when its inputs did not change. */
  readonly force: boolean;
  /** Draw only these icon ids (the others keep their pictures). */
  readonly only: readonly string[] | undefined;
  /** Plan only: print what would be drawn and write nothing. */
  readonly dryRun: boolean;
}

/** One picture file in the report. */
export interface IconFileEntry {
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
}

export interface IconReportEntry {
  readonly id: string;
  readonly group: string;
  readonly kind: IconJob['kind'];
  /** Hash of the inputs, the camera, and the render script: equal means up to date. */
  readonly key: string;
  readonly files: readonly IconFileEntry[];
}

export interface IconReport {
  readonly icons: readonly IconReportEntry[];
  readonly missing: readonly { readonly id: string; readonly reason: string }[];
  /** Bytes of every picture, and of the largest size only. */
  readonly totalBytes: number;
  readonly largestBytes: number;
}

/** One icon in the list the web reads. */
export interface GeneratedIcon {
  readonly id: string;
  readonly group: string;
  /** Widths of the files, smallest first: `<id>-<width>.webp`. */
  readonly widths: readonly number[];
  /** Aspect of the picture: width over height. */
  readonly aspect: number;
}

/** The key of a job: its settings without paths, the bytes of its inputs, and the script. */
export async function jobKey(job: IconJob, scriptHash: string): Promise<string> {
  const inputs = await Promise.all(jobInputs(job).map((file) => fileSha256(file)));
  const shape =
    job.kind === 'lake'
      ? { kind: job.kind, camera: job.camera, size: job.size, parts: Object.keys(job.parts).sort() }
      : job.kind === 'decal'
        ? { kind: job.kind, camera: job.camera, size: job.size, uv: job.uv, aspect: job.aspect }
        : {
            kind: job.kind,
            camera: job.camera,
            size: job.size,
            hide: job.hide ?? [],
            pose: job.pose ?? null,
            light: job.light ?? null,
            textures: job.textures === undefined ? [] : Object.keys(job.textures).sort(),
          };
  return sha256(
    JSON.stringify({
      script: scriptHash,
      scales: ICON_SCALES,
      quality: ICON_QUALITY,
      shape,
      outerGround: job.kind === 'lake' ? job.outerGround : null,
      inputs,
    }),
  );
}

/**
 * The key the report keeps for an icon: the key of its inputs now only when this run drew it,
 * else the key it had. A run with `--only` leaves every other icon as it was, so an icon whose
 * inputs changed stays out of date and the next run draws it (before, `--only` wrote every
 * icon's new key and so marked pictures it never drew as current). A failed redraw keeps the old
 * key too, so the next run tries again.
 */
export function reportKey(
  drawnNow: boolean,
  fresh: string | undefined,
  previous: string | undefined,
): string {
  return (drawnNow ? fresh : previous) ?? '';
}

/** Blender from `--blender`, `BLENDER_PATH`, the newest Windows install, or the PATH. */
export function findBlender(
  explicit: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): string {
  if (explicit !== undefined && explicit.trim() !== '') return explicit;
  const fromEnv = env.BLENDER_PATH;
  if (fromEnv !== undefined && fromEnv.trim() !== '') return fromEnv;
  if (process.platform === 'win32') {
    const root = path.join(env.ProgramFiles ?? 'C:\\Program Files', 'Blender Foundation');
    if (existsSync(root)) {
      const installs = readdirSync(root)
        .filter((name) => existsSync(path.join(root, name, 'blender.exe')))
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
      const newest = installs.at(-1);
      if (newest !== undefined) return path.join(root, newest, 'blender.exe');
    }
  }
  return 'blender';
}

function runBlender(
  blender: string,
  args: readonly string[],
  log: (line: string) => void,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(blender, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const tail: string[] = [];
    const watch = (stream: NodeJS.ReadableStream) => {
      createInterface({ input: stream }).on('line', (line) => {
        if (line.startsWith('icon ')) log(`  ${line}`);
        tail.push(line);
        if (tail.length > 40) tail.shift();
      });
    };
    watch(child.stdout);
    watch(child.stderr);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) log(tail.join('\n'));
      resolve(code ?? 1);
    });
  });
}

async function readReport(file: string): Promise<IconReport | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as IconReport;
  } catch {
    return undefined;
  }
}

async function measure(file: string): Promise<IconFileEntry | undefined> {
  if (!existsSync(file)) return undefined;
  const bytes = new Uint8Array(await readFile(file));
  const size = webpSize(bytes);
  if (size === undefined) return undefined;
  return { file: displayPath(file), width: size.width, height: size.height, bytes: bytes.length };
}

function placedAssets(layoutFile: string): string[] {
  const layout = JSON.parse(readFileSync(layoutFile, 'utf8')) as {
    placements?: { asset?: unknown }[];
  };
  const ids = (layout.placements ?? [])
    .map((placement) => placement.asset)
    .filter((asset): asset is string => typeof asset === 'string');
  return [...new Set(ids)].sort();
}

/** The designs of a sticker sheet's layout file (`<sheet>_layout.json`). */
export function stickerCells(layoutFile: string): StickerCell[] {
  const layout = JSON.parse(readFileSync(layoutFile, 'utf8')) as {
    stickers?: { name?: unknown; uv?: unknown; aspect?: unknown }[];
  };
  return (layout.stickers ?? []).flatMap((sticker) => {
    const { name, uv, aspect } = sticker;
    const rectangle =
      Array.isArray(uv) && uv.length === 4 && uv.every((value) => typeof value === 'number')
        ? (uv as [number, number, number, number])
        : undefined;
    if (typeof name !== 'string' || rectangle === undefined || typeof aspect !== 'number') {
      return [];
    }
    return [{ name, uv: rectangle, aspect }];
  });
}

/**
 * Plans every icon, draws the ones whose inputs changed (one Blender process per drawing
 * script), checks every file, and writes the web's list and the report. Exit code 0 when every
 * planned icon has its pictures, 1 otherwise.
 */
export async function runIcons(
  options: IconOptions,
  gameData: CatalogData & IconGameData,
  env: Readonly<Record<string, string | undefined>>,
  log: (line: string) => void = (line) => {
    console.log(line);
  },
): Promise<number> {
  for (const file of [options.source, options.generationManifest]) {
    if (!existsSync(file)) {
      log(`Not found: ${displayPath(file)}. The icons need the Blender sources.`);
      return 1;
    }
  }
  const assets = await readGenerationManifest(options.generationManifest);
  const webManifest = await readWebManifest(options.webManifest);
  const slots = listModelSlots(webManifest, gameData);
  const mapping = buildMapping(assets, slots, gameData, webManifest.wearableCategories);
  const plan = planIcons({
    source: options.source,
    slots,
    sourceOfSlot: mapping.sourceOfSlot,
    assetsById: new Map(assets.map((asset) => [asset.id, asset])),
    gameData,
    exists: existsSync,
    placedAssets,
    stickerCells,
  });
  for (const entry of plan.missing) log(`Missing ${entry.id}: ${entry.reason}`);

  const iconsDir = path.join(options.out, 'icons');
  const previous = await readReport(options.report);
  const previousById = new Map(previous?.icons.map((entry) => [entry.id, entry]));
  const scriptHashes = new Map<string, string>();
  for (const script of [RENDER_SCRIPT, DECAL_SCRIPT]) {
    scriptHashes.set(script, sha256(await readFile(script)));
  }
  const only = options.only === undefined ? undefined : new Set(options.only);
  const unknown = [...(only ?? [])].filter((id) => !plan.jobs.some((job) => job.id === id));
  if (unknown.length > 0) {
    log(`Unknown icon ids: ${unknown.join(', ')}.`);
    return 1;
  }

  const keys = new Map<string, string>();
  const stale: IconJob[] = [];
  for (const job of plan.jobs) {
    const key = await jobKey(job, scriptHashes.get(scriptOf(job)) ?? '');
    keys.set(job.id, key);
    const files = jobSizes(job).map(({ width }) => iconFile(iconsDir, job, width));
    const upToDate =
      previousById.get(job.id)?.key === key && files.every((file) => existsSync(file));
    const wanted = only === undefined ? options.force || !upToDate : only.has(job.id);
    if (wanted) stale.push(job);
  }
  log(`Icons: ${plan.jobs.length} planned, ${stale.length} to draw.`);
  if (options.dryRun) {
    for (const job of stale) log(`  would draw ${job.group}/${job.id}`);
    return 0;
  }

  const failed: string[] = [];
  for (const script of [RENDER_SCRIPT, DECAL_SCRIPT]) {
    const batch = stale.filter((job) => scriptOf(job) === script);
    if (batch.length === 0) continue;
    const work = await mkdtemp(path.join(os.tmpdir(), 'deeppull-icons-'));
    try {
      const jobsFile = path.join(work, 'jobs.json');
      const resultFile = path.join(work, 'result.json');
      await mkdir(iconsDir, { recursive: true });
      await writeFile(
        jobsFile,
        JSON.stringify({
          settings: {
            out: iconsDir,
            staging: path.join(work, 'staging'),
            scales: ICON_SCALES,
            quality: ICON_QUALITY,
          },
          jobs: batch,
        }),
      );
      const blender = findBlender(options.blender, env);
      log(`Drawing with ${blender} (${path.basename(script)})`);
      const code = await runBlender(
        blender,
        ['--background', '--factory-startup', '--python', script, '--', jobsFile, resultFile],
        log,
      );
      const result = existsSync(resultFile)
        ? (JSON.parse(await readFile(resultFile, 'utf8')) as {
            results: { id: string; ok: boolean; error?: string }[];
          })
        : { results: [] };
      const done = new Set(result.results.filter((entry) => entry.ok).map((entry) => entry.id));
      failed.push(...batch.filter((job) => !done.has(job.id)).map((job) => job.id));
      for (const entry of result.results.filter((candidate) => !candidate.ok)) {
        log(`Failed ${entry.id}: ${entry.error ?? 'unknown error'}`);
      }
      if (code !== 0) log(`Blender exited with code ${code}.`);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  const entries: IconReportEntry[] = [];
  const generated: GeneratedIcon[] = [];
  const errors: string[] = failed.map((id) => `${id}: Blender did not draw it.`);
  for (const job of plan.jobs) {
    const sizes = jobSizes(job);
    const files = await Promise.all(
      sizes.map(({ width }) => measure(iconFile(iconsDir, job, width))),
    );
    const complete = files.every((file, index) => {
      const size = sizes[index];
      if (file === undefined || size === undefined) return false;
      return file.width === size.width && file.height === size.height;
    });
    if (!complete) {
      if (!failed.includes(job.id))
        errors.push(`${job.id}: a picture is missing or has the wrong size.`);
      continue;
    }
    const measured = files.filter((file): file is IconFileEntry => file !== undefined);
    const key = reportKey(
      stale.some((drawn) => drawn.id === job.id) && !failed.includes(job.id),
      keys.get(job.id),
      previousById.get(job.id)?.key,
    );
    entries.push({ id: job.id, group: job.group, kind: job.kind, key, files: measured });
    generated.push({
      id: job.id,
      group: job.group,
      widths: [...sizes].map((size) => size.width).sort((a, b) => a - b),
      aspect: Math.round((job.size[0] / job.size[1]) * 1000) / 1000,
    });
  }
  entries.sort((a, b) => a.id.localeCompare(b.id, 'en'));
  generated.sort((a, b) => a.id.localeCompare(b.id, 'en'));

  const totalBytes = entries.reduce(
    (sum, entry) => sum + entry.files.reduce((files, file) => files + file.bytes, 0),
    0,
  );
  const largestBytes = entries.reduce((sum, entry) => sum + (entry.files[0]?.bytes ?? 0), 0);
  const report: IconReport = { icons: entries, missing: plan.missing, totalBytes, largestBytes };
  await writeIfChanged(options.report, await formatJson(report));
  await writeIfChanged(options.manifest, await formatJson({ icons: generated }));

  const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
  log(
    `Icons: ${entries.length} with pictures, ${kb(totalBytes)} in all (${kb(largestBytes)} at the largest size, ${entries.length === 0 ? '0 KB' : kb(largestBytes / entries.length)} on average).`,
  );
  log(`List: ${displayPath(options.manifest, REPO_ROOT)}`);
  for (const error of errors) log(`Error: ${error}`);
  return errors.length === 0 ? 0 : 1;
}
