import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { fileSha256, formatJson, sha256, writeIfChanged } from '../files.ts';
import { decodePng, encodePng, type RgbaImage } from '../impostor/png.ts';
import { encodingArguments, type CommandRunner, type TextureUse, type Toktx } from '../textures.ts';

/**
 * The ground texture step of the pipeline (ADR 0007 point 8): the tiling texture sets of the
 * terrain splat, from CC0 ambientCG downloads kept untracked below
 * `assets-src/asset for game/_textures/ground/<AssetId>/` (each in its own folder, read as data
 * only). For every layer it writes, below the public asset folder:
 *
 * - `ground/<layer>-albedo.ktx2`: the sRGB color with the roughness in alpha (ETC1S, like every
 *   color texture of the pipeline; alpha stays linear).
 * - `ground/<layer>-normal.ktx2`: the OpenGL convention normal (UASTC, like every data
 *   texture).
 *
 * Both carry mipmaps. The layer list, the tile sizes, and the mean linear color of every albedo
 * go to `apps/web/src/assets/ground-textures.generated.json`: the terrain material divides each
 * albedo by its mean, so the texture brings detail while the biome tint of the terrain keeps
 * the color. Without toktx the step writes nothing and the files of the previous run stay.
 */

/** Bump when the step changes the bytes it writes: every layer is encoded again. */
export const GROUND_VERSION = 1;

export type GroundLayerId = 'grass' | 'soil' | 'rock';

/** The tiling sets of the paved ground: Town's square, the paths, forecourts, and driveways. */
export type PavingSetId = 'stone' | 'gravel' | 'concrete' | 'asphalt';

export interface TextureSetSource<Id extends string = string> {
  readonly layer: Id;
  /** The ambientCG asset id, which is also its source folder. */
  readonly assetId: string;
  /** Meters of ground one repeat of the texture covers. */
  readonly tileMeters: number;
}

export type GroundLayerSource = TextureSetSource<GroundLayerId>;

/**
 * The three layers: a meadow grass with dry blades, a brown soil with small stones for slopes
 * and banks, and a weathered rock for the steepest ground. Tile sizes follow the real size of
 * the scans (Grass004 covers 1.4 m) and are a little larger so the repeat reads less.
 */
export const GROUND_LAYERS: readonly GroundLayerSource[] = [
  { layer: 'grass', assetId: 'Grass004', tileMeters: 2.2 },
  { layer: 'soil', assetId: 'Ground067', tileMeters: 2.6 },
  { layer: 'rock', assetId: 'Rock030', tileMeters: 4 },
];

/**
 * The paving sets (bug 112): old granite setts with grass in the joints for Town's square
 * (PavingStones070, 1.15 m a repeat as scanned), a sandy gravel with pebbles for the paths
 * (Ground062S, 1.6 m), a weathered concrete for the forecourts (Concrete047A), and a worn light
 * asphalt for the driveways (Asphalt031). The farms' packed earth uses the soil layer above.
 * Written as `ground/paving-<set>-albedo.ktx2` and `-normal.ktx2`, listed in
 * `apps/web/src/assets/paving-textures.generated.json`.
 */
export const PAVING_SETS: readonly TextureSetSource<PavingSetId>[] = [
  { layer: 'stone', assetId: 'PavingStones070', tileMeters: 1.15 },
  { layer: 'gravel', assetId: 'Ground062S', tileMeters: 1.6 },
  { layer: 'concrete', assetId: 'Concrete047A', tileMeters: 2.4 },
  { layer: 'asphalt', assetId: 'Asphalt031', tileMeters: 2 },
];

/** The source files of a layer inside its folder (the 1K PNG download of ambientCG). */
export function layerSourceFiles(
  folder: string,
  assetId: string,
): { readonly color: string; readonly roughness: string; readonly normal: string } {
  const stem = path.join(folder, assetId, `${assetId}_1K-PNG`);
  return {
    color: `${stem}_Color.png`,
    roughness: `${stem}_Roughness.png`,
    normal: `${stem}_NormalGL.png`,
  };
}

/** The color of an image with the red channel of another image in its alpha. */
export function packAlbedoRoughness(color: RgbaImage, roughness: RgbaImage): RgbaImage {
  if (color.width !== roughness.width || color.height !== roughness.height) {
    throw new RangeError(
      `The roughness is ${roughness.width} x ${roughness.height}, the color ${color.width} x ${color.height}.`,
    );
  }
  const data = new Uint8Array(color.data.length);
  for (let at = 0; at < data.length; at += 4) {
    data[at] = color.data[at] ?? 0;
    data[at + 1] = color.data[at + 1] ?? 0;
    data[at + 2] = color.data[at + 2] ?? 0;
    data[at + 3] = roughness.data[at] ?? 0;
  }
  return { width: color.width, height: color.height, data };
}

function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value: number): number {
  const v = Math.min(1, Math.max(0, value));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}

/** The linear value of every sRGB byte. */
const LINEAR = Array.from({ length: 256 }, (_, value) => srgbToLinear(value / 255));

/** The mean linear color of an sRGB image, rounded to four decimals. */
export function meanLinearColor(image: RgbaImage): [number, number, number] {
  const table = LINEAR;
  const sums = [0, 0, 0];
  const pixels = image.width * image.height;
  for (let at = 0; at < pixels * 4; at += 4) {
    sums[0] = (sums[0] ?? 0) + (table[image.data[at] ?? 0] ?? 0);
    sums[1] = (sums[1] ?? 0) + (table[image.data[at + 1] ?? 0] ?? 0);
    sums[2] = (sums[2] ?? 0) + (table[image.data[at + 2] ?? 0] ?? 0);
  }
  const round = (value: number) => Math.round((value / Math.max(1, pixels)) * 10_000) / 10_000;
  return [round(sums[0] ?? 0), round(sums[1] ?? 0), round(sums[2] ?? 0)];
}

/** How a level of a mipmap chain averages its four parent texels. */
export type MipKind = 'color' | 'normal';

/**
 * The next level of a mipmap chain: every texel the mean of a 2 by 2 block of the level above,
 * so the chain of a tiling texture never bleeds its edges (toktx's own mipmaps clamp at the
 * edges, and toktx 4.4 does not take its wrap mode). Color is averaged in linear light (the
 * alpha, a roughness, as it is); a normal is averaged as a vector and made unit again.
 */
export function halveLevel(image: RgbaImage, kind: MipKind): RgbaImage {
  const width = Math.max(1, image.width >> 1);
  const height = Math.max(1, image.height >> 1);
  const data = new Uint8Array(width * height * 4);
  const stepX = image.width > 1 ? 2 : 1;
  const stepY = image.height > 1 ? 2 : 1;
  const sum = [0, 0, 0, 0];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      sum.fill(0);
      for (let dy = 0; dy < stepY; dy += 1) {
        for (let dx = 0; dx < stepX; dx += 1) {
          const at = ((y * stepY + dy) * image.width + (x * stepX + dx)) * 4;
          for (let channel = 0; channel < 4; channel += 1) {
            const value = (image.data[at + channel] ?? 0) / 255;
            const linear =
              kind === 'color' && channel < 3
                ? (LINEAR[image.data[at + channel] ?? 0] ?? 0)
                : value;
            sum[channel] = (sum[channel] ?? 0) + linear;
          }
        }
      }
      const count = stepX * stepY;
      const out = (y * width + x) * 4;
      if (kind === 'normal') {
        const nx = ((sum[0] ?? 0) / count) * 2 - 1;
        const ny = ((sum[1] ?? 0) / count) * 2 - 1;
        const nz = ((sum[2] ?? 0) / count) * 2 - 1;
        const length = Math.hypot(nx, ny, nz) || 1;
        data[out] = Math.round(((nx / length) * 0.5 + 0.5) * 255);
        data[out + 1] = Math.round(((ny / length) * 0.5 + 0.5) * 255);
        data[out + 2] = Math.round(((nz / length) * 0.5 + 0.5) * 255);
      } else {
        for (let channel = 0; channel < 3; channel += 1) {
          data[out + channel] = Math.round(linearToSrgb((sum[channel] ?? 0) / count) * 255);
        }
      }
      data[out + 3] = Math.round(((sum[3] ?? 0) / count) * 255);
    }
  }
  return { width, height, data };
}

/** The whole mipmap chain of an image, finest first, down to 1 by 1. */
export function mipChain(image: RgbaImage, kind: MipKind): RgbaImage[] {
  const levels = [image];
  let level = image;
  while (level.width > 1 || level.height > 1) {
    level = halveLevel(level, kind);
    levels.push(level);
  }
  return levels;
}

/** toktx arguments for one tiling texture with its own mipmap chain, finest level first. */
export function groundToktxArguments(
  use: TextureUse,
  output: string,
  levels: readonly string[],
): string[] {
  return ['--t2', '--mipmap', ...encodingArguments(use), output, ...levels];
}

/** One layer as the game reads it. */
export interface GroundLayerFile {
  readonly layer: string;
  readonly source: string;
  readonly tileMeters: number;
  /** The mean linear color of the albedo. */
  readonly mean: readonly [number, number, number];
  /** File names below `/assets/ground/`. */
  readonly albedo: string;
  readonly normal: string;
  /** Hash of the sources and settings the files were encoded from: an unchanged key skips them. */
  readonly cacheKey: string;
}

/** The generated list the game imports. */
export interface GroundTexturesFile {
  readonly version: number;
  readonly layers: readonly GroundLayerFile[];
}

export interface GroundContext {
  /** The folder of the downloads: one folder per ambientCG asset id. */
  readonly sources: string;
  /** The public asset folder of the game. */
  readonly out: string;
  /** The generated JSON in the game's sources. */
  readonly generated: string;
  readonly toktx: Toktx;
  readonly runner: CommandRunner;
  readonly force: boolean;
  readonly log: (line: string) => void;
}

async function encode(
  toktx: Toktx,
  runner: CommandRunner,
  use: TextureUse,
  image: RgbaImage,
  kind: MipKind,
): Promise<Uint8Array> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'deeppull-ground-'));
  try {
    const levels: string[] = [];
    for (const [index, level] of mipChain(image, kind).entries()) {
      const file = path.join(directory, `level-${index}.png`);
      await writeFile(file, encodePng(level));
      levels.push(file);
    }
    const output = path.join(directory, 'output.ktx2');
    const result = await runner(toktx.path, groundToktxArguments(use, output, levels));
    if (result.code !== 0) throw new Error(`toktx failed: ${result.stderr.trim()}`);
    return new Uint8Array(await readFile(output));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** The cache keys of the last run, by layer, from the generated JSON (empty when unreadable). */
async function previousKeys(generated: string): Promise<ReadonlyMap<string, string>> {
  const keys = new Map<string, string>();
  if (!existsSync(generated)) return keys;
  try {
    const parsed = JSON.parse(await readFile(generated, 'utf8')) as {
      layers?: readonly Partial<GroundLayerFile>[];
    };
    for (const layer of parsed.layers ?? []) {
      if (typeof layer.layer === 'string' && typeof layer.cacheKey === 'string') {
        keys.set(layer.layer, layer.cacheKey);
      }
    }
  } catch {
    // A broken list only means every layer is encoded again.
  }
  return keys;
}

/**
 * Encodes every layer whose sources or settings changed (the generated JSON holds the key of the
 * last run) and writes the generated JSON. Throws when a source is missing.
 */
export async function runGroundTextures(context: GroundContext): Promise<GroundTexturesFile> {
  return runTextureSets(context, GROUND_LAYERS, '');
}

/**
 * The paving sets, as `runGroundTextures` does the terrain's: into the same `ground` folder with
 * the file prefix `paving-`, listed in the generated JSON of `context`.
 */
export async function runPavingTextures(context: GroundContext): Promise<GroundTexturesFile> {
  return runTextureSets(context, PAVING_SETS, PAVING_FILE_PREFIX);
}

/** The prefix of the paving files in the `ground` folder. */
export const PAVING_FILE_PREFIX = 'paving-';

async function runTextureSets(
  context: GroundContext,
  sets: readonly TextureSetSource[],
  prefix: string,
): Promise<GroundTexturesFile> {
  const folder = path.join(context.out, 'ground');
  const previous = await previousKeys(context.generated);
  const layers: GroundLayerFile[] = [];
  for (const source of sets) {
    const files = layerSourceFiles(context.sources, source.assetId);
    for (const file of Object.values(files)) {
      if (!existsSync(file)) throw new Error(`The ground texture source ${file} is missing.`);
    }
    const albedoName = `${prefix}${source.layer}-albedo.ktx2`;
    const normalName = `${prefix}${source.layer}-normal.ktx2`;
    const albedoFile = path.join(folder, albedoName);
    const normalFile = path.join(folder, normalName);
    const key = sha256(
      [
        `ground|${GROUND_VERSION}|${context.toktx.version}`,
        source.assetId,
        await fileSha256(files.color),
        await fileSha256(files.roughness),
        await fileSha256(files.normal),
      ].join('|'),
    );
    const color = decodePng(new Uint8Array(await readFile(files.color)));
    const mean = meanLinearColor(color);
    const current =
      !context.force &&
      previous.get(source.layer) === key &&
      existsSync(albedoFile) &&
      existsSync(normalFile);
    if (current) {
      context.log(`ground ${prefix}${source.layer}: unchanged`);
    } else {
      const roughness = decodePng(new Uint8Array(await readFile(files.roughness)));
      const packed = packAlbedoRoughness(color, roughness);
      const normal = decodePng(new Uint8Array(await readFile(files.normal)));
      await writeIfChanged(
        albedoFile,
        await encode(context.toktx, context.runner, 'color', packed, 'color'),
      );
      await writeIfChanged(
        normalFile,
        await encode(context.toktx, context.runner, 'data', normal, 'normal'),
      );
      context.log(`ground ${prefix}${source.layer}: encoded from ${source.assetId}`);
    }
    layers.push({
      layer: source.layer,
      source: source.assetId,
      tileMeters: source.tileMeters,
      mean,
      albedo: albedoName,
      normal: normalName,
      cacheKey: key,
    });
  }
  const file: GroundTexturesFile = { version: GROUND_VERSION, layers };
  await writeIfChanged(context.generated, await formatJson(file));
  return file;
}
