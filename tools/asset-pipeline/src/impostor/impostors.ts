import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { NodeIO } from '@gltf-transform/core';

import { fileSha256, formatJson, isInside, sha256, writeIfChanged } from '../files.ts';
import { publicUrl } from '../paths.ts';
import { encodingArguments, type CommandRunner, type TextureUse, type Toktx } from '../textures.ts';
import { albedoImage, normalImage, type AtlasLevel } from './atlas.ts';
import { bakeImpostor, type ImpostorMeta } from './bake.ts';
import { TREE_VIEW_LAYOUT, type ViewLayout } from './layout.ts';
import { encodePng, type RgbaImage } from './png.ts';

/**
 * The impostor step of the pipeline: for every model slot the game draws far away as a picture
 * (`IMPOSTOR_MODELS` in `apps/web/src/assets/manifest.ts`: the trees of the region scatter with
 * the tree views, the buildings with the building views, `impostorLayoutOf`), bakes the atlas of its finest level from its Blender export and writes, below the public
 * asset folder:
 *
 * - `impostors/<slot>.json`: the view layout, the sphere and box of the model, and the file
 *   names of the two textures (`ImpostorFile`).
 * - `impostors/<slot>-albedo.ktx2`: sRGB albedo with coverage in alpha (ETC1S, like every color
 *   texture of the pipeline).
 * - `impostors/<slot>-normal.ktx2`: the normal in the model's frame with the occlusion in alpha
 *   (UASTC, like every data texture).
 * - `impostors/<slot>-emissive.ktx2`, only for a model whose material emits light (lit windows):
 *   the emitted light as sRGB color with coverage in alpha (ETC1S). Named in the JSON when written.
 *
 * Both textures carry the bake's own mipmap chain (`atlas.ts`). The atlases are KTX2 only: the
 * game never builds mipmaps of its own for them, so without toktx the step writes nothing and
 * the files of the previous run stay.
 */

/** Bump when the bake changes the bytes it writes: every impostor is baked again. */
export const IMPOSTOR_VERSION = 1;

/** The JSON the game reads. */
export interface ImpostorFile extends ImpostorMeta {
  readonly version: number;
  readonly slot: string;
  /** File names next to the JSON. */
  readonly albedo: string;
  readonly normal: string;
  /** The emitted light's atlas, only when the model emits any. */
  readonly emissive?: string;
}

export interface ImpostorJob {
  readonly slot: string;
  readonly source: string;
  /** The views of this slot (`impostorLayoutOf`); the context's or the tree views without. */
  readonly layout?: ViewLayout;
}

/** One impostor in the report. */
export interface ImpostorEntry {
  readonly slot: string;
  readonly source: string;
  /** The JSON, then the albedo, normal, and (when written) emissive textures, as display paths. */
  readonly outputs: readonly string[];
  readonly url: string;
  readonly bytes: number;
  readonly atlas: string;
  readonly sourceSha256: string;
  readonly outputSha256: readonly string[];
  readonly cacheKey: string;
}

export interface ImpostorStep {
  readonly entries: readonly ImpostorEntry[];
  readonly errors: readonly string[];
  /** Outputs of the previous run that were removed: their slot has no impostor any more. */
  readonly removed: readonly string[];
  readonly written: number;
}

export interface ImpostorContext {
  readonly io: NodeIO;
  readonly out: string;
  readonly toktx: Toktx | undefined;
  readonly runner: CommandRunner;
  readonly previous: readonly ImpostorEntry[];
  readonly force: boolean;
  readonly shown: (file: string) => string;
  /** Resolves a display path of the report back to a file. */
  readonly resolve: (shown: string) => string;
  readonly log: (line: string) => void;
  readonly layout?: ViewLayout;
}

/** The files of an impostor below the public asset folder. */
export function impostorFiles(
  out: string,
  slot: string,
): {
  readonly json: string;
  readonly albedo: string;
  readonly normal: string;
  readonly emissive: string;
} {
  const folder = path.join(out, 'impostors');
  return {
    json: path.join(folder, `${slot}.json`),
    albedo: path.join(folder, `${slot}-albedo.ktx2`),
    normal: path.join(folder, `${slot}-normal.ktx2`),
    emissive: path.join(folder, `${slot}-emissive.ktx2`),
  };
}

/** toktx arguments for an atlas with its own levels, finest first. */
export function atlasToktxArguments(
  use: TextureUse,
  output: string,
  levels: readonly string[],
): string[] {
  return ['--t2', '--mipmap', ...encodingArguments(use), output, ...levels];
}

async function encodeAtlas(
  toktx: Toktx,
  runner: CommandRunner,
  use: TextureUse,
  images: readonly RgbaImage[],
  output: string,
): Promise<Uint8Array> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'deeppull-impostor-'));
  try {
    const inputs: string[] = [];
    for (const [index, image] of images.entries()) {
      const file = path.join(directory, `level-${index}.png`);
      await writeFile(file, encodePng(image));
      inputs.push(file);
    }
    const target = path.join(directory, 'atlas.ktx2');
    const result = await runner(toktx.path, atlasToktxArguments(use, target, inputs));
    if (result.code !== 0) {
      throw new Error(`toktx failed on ${path.basename(output)}: ${result.stderr.trim()}`);
    }
    return new Uint8Array(await readFile(target));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Bakes, encodes, and writes the impostors of `jobs`; unchanged ones are kept as they are. */
export async function runImpostors(
  jobs: readonly ImpostorJob[],
  context: ImpostorContext,
): Promise<ImpostorStep> {
  const entries: ImpostorEntry[] = [];
  const errors: string[] = [];
  const previousBySlot = new Map(context.previous.map((entry) => [entry.slot, entry]));
  let written = 0;
  const keep = (slot: string): boolean => {
    const before = previousBySlot.get(slot);
    if (before === undefined) return false;
    if (!before.outputs.every((output) => existsSync(context.resolve(output)))) return false;
    entries.push(before);
    return true;
  };
  for (const job of jobs) {
    const layout = job.layout ?? context.layout ?? TREE_VIEW_LAYOUT;
    try {
      if (context.toktx === undefined) {
        keep(job.slot);
        continue;
      }
      const sourceBytes = new Uint8Array(await readFile(job.source));
      const sourceSha256 = sha256(sourceBytes);
      const cacheKey = sha256(
        `impostor|${IMPOSTOR_VERSION}|${context.toktx.version}|${JSON.stringify(layout)}|${sourceSha256}`,
      );
      const files = impostorFiles(context.out, job.slot);
      const cached = previousBySlot.get(job.slot);
      if (!context.force && cached?.cacheKey === cacheKey) {
        const kept = cached.outputs.map((output) => context.resolve(output));
        const hashes = await Promise.all(kept.map((file) => fileSha256(file)));
        if (hashes.every((hash, index) => hash === cached.outputSha256[index])) {
          entries.push({ ...cached, source: context.shown(job.source) });
          continue;
        }
      }
      const started = Date.now();
      const bake = bakeImpostor(await context.io.read(job.source), layout);
      const albedo = await encodeAtlas(
        context.toktx,
        context.runner,
        'color',
        bake.levels.map((level: AtlasLevel) => albedoImage(level)),
        files.albedo,
      );
      const normal = await encodeAtlas(
        context.toktx,
        context.runner,
        'data',
        bake.levels.map((level: AtlasLevel) => normalImage(level)),
        files.normal,
      );
      const emissive =
        bake.emissive === undefined
          ? undefined
          : await encodeAtlas(
              context.toktx,
              context.runner,
              'color',
              bake.emissive.map((level: AtlasLevel) => albedoImage(level)),
              files.emissive,
            );
      const file: ImpostorFile = {
        version: IMPOSTOR_VERSION,
        slot: job.slot,
        ...bake.meta,
        albedo: path.basename(files.albedo),
        normal: path.basename(files.normal),
        ...(emissive === undefined ? {} : { emissive: path.basename(files.emissive) }),
      };
      const json = await formatJson(file);
      await writeIfChanged(files.json, json);
      await writeIfChanged(files.albedo, albedo);
      await writeIfChanged(files.normal, normal);
      if (emissive === undefined) await rm(files.emissive, { force: true });
      else await writeIfChanged(files.emissive, emissive);
      written += 1;
      const textures = emissive === undefined ? [albedo, normal] : [albedo, normal, emissive];
      const outputs = [files.json, files.albedo, files.normal];
      if (emissive !== undefined) outputs.push(files.emissive);
      const textureBytes = textures.reduce((sum, texture) => sum + texture.byteLength, 0);
      entries.push({
        slot: job.slot,
        source: context.shown(job.source),
        outputs: outputs.map((output) => context.shown(output)),
        url: publicUrl(context.out, files.json),
        bytes: Buffer.byteLength(json) + textureBytes,
        atlas: `${bake.meta.width} x ${bake.meta.height}, ${layout.azimuths} x ${layout.elevations.length} views of ${layout.frame}`,
        sourceSha256,
        outputSha256: [sha256(json), ...textures.map((texture) => sha256(texture))],
        cacheKey,
      });
      context.log(
        `impostor ${job.slot.padEnd(16)} ${(textureBytes / 1e6).toFixed(2)} MB in ${((Date.now() - started) / 1000).toFixed(1)} s`,
      );
    } catch (error) {
      errors.push(
        `impostor ${job.slot} (${context.shown(job.source)}): ${error instanceof Error ? error.message : String(error)}`,
      );
      keep(job.slot);
    }
  }
  // The outputs of slots that no longer have an impostor go.
  const current = new Set(entries.flatMap((entry) => entry.outputs));
  const removed: string[] = [];
  for (const entry of context.previous) {
    for (const output of entry.outputs) {
      if (current.has(output)) continue;
      const file = context.resolve(output);
      if (!isInside(context.out, file) || !existsSync(file)) continue;
      await rm(file, { force: true });
      removed.push(output);
    }
  }
  return { entries, errors, removed, written };
}
