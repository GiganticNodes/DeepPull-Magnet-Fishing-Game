import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { slugify } from '../catalog.ts';
import { fileSha256, formatJson, sha256, writeIfChanged } from '../files.ts';
import { toktxArguments, type CommandRunner, type TextureUse, type Toktx } from '../textures.ts';

/**
 * The cosmetic texture step of the pipeline (PRD 8.18): the texture sets the game swaps onto a
 * model it already draws, and the sticker sheet it cuts decals from. Paint finishes (C-184 to
 * C-186) are made per player vehicle and magnet skins (C-187 to C-190) per magnet, each on the
 * UVs of its base model, by the Blender scripts in `assets-src/asset for game/cosmetics/`: the
 * set on the base the finish was authored on lies in the cosmetic's folder, the set on every
 * other base in `<cosmetic folder>/<base asset folder>/`. Every map is written below the public
 * asset folder as KTX2 with mipmaps (albedo and emissive ETC1S sRGB, normal and ORM UASTC
 * linear, as the models' own textures):
 *
 * - `cosmetics/paint/<finish>/<vehicle slot>-<map>.ktx2`
 * - `cosmetics/skin/<skin>/<magnet slot>-<map>.ktx2`
 * - `cosmetics/stickers/sheet-<map>.ktx2`
 *
 * and listed in `apps/web/src/assets/cosmetic-textures.generated.json`. The game loads a set
 * only while a drawn model wears it.
 */

/** Bump when the step changes the bytes it writes: every set is encoded again. */
export const COSMETIC_TEXTURES_VERSION = 1;

/** The asset folder of the sticker sheet (C-191) below `cosmetics/`. */
export const STICKER_SHEET_FOLDER = 'vehicle-stickers-8-designs';

export type CosmeticMap = 'albedo' | 'normal' | 'orm' | 'emissive';

const MAP_USE: Readonly<Record<CosmeticMap, TextureUse>> = {
  albedo: 'color',
  emissive: 'color',
  normal: 'data',
  orm: 'data',
};

/** The cosmetics of the game data this step reads. */
export interface CosmeticEntry {
  readonly id: number;
  readonly name: string;
  readonly category: string;
}

/** One base model: its manifest slot and the folder name of its source asset. */
export interface CosmeticBase {
  readonly slot: string;
  /** The source asset's folder name: `pickup-with-winch`. */
  readonly folder: string;
}

export interface CosmeticPlanInput {
  /** The Blender output root, `assets-src/asset for game`. */
  readonly source: string;
  readonly cosmetics: readonly CosmeticEntry[];
  /** The vehicle a paint is bought for, by its slot (`pickup` for `Metallic paint (Pickup)`). */
  readonly vehicles: readonly CosmeticBase[];
  /** Every magnet a skin is drawn on. */
  readonly magnets: readonly CosmeticBase[];
  readonly exists: (file: string) => boolean;
  /** The base asset folder a set at the top of a cosmetic folder was made on (its report). */
  readonly topBaseFolder: (cosmeticFolder: string) => string | undefined;
}

/** One texture set to encode. */
export interface CosmeticSetJob {
  readonly kind: 'paint' | 'skin';
  /** The finish or skin slug: `metallic`, `golden-magnet`. */
  readonly set: string;
  /** The manifest slot of the model it goes on. */
  readonly model: string;
  /** Source PNG per map. */
  readonly sources: Readonly<Partial<Record<CosmeticMap, string>>>;
}

export interface CosmeticPlan {
  readonly sets: readonly CosmeticSetJob[];
  readonly stickers:
    | {
        readonly sources: Readonly<Record<'albedo' | 'normal' | 'orm', string>>;
        readonly layout: string;
      }
    | undefined;
  readonly missing: readonly { readonly id: string; readonly reason: string }[];
}

/** The finish slug of a paint cosmetic: `solid-color` for `Solid color paint (Pickup)`. */
export function paintFinishOf(name: string): { finish: string; vehicle: string } | undefined {
  const match = /^(.+) paint \((.+)\)$/.exec(name);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  return { finish: slugify(match[1]), vehicle: slugify(match[2]) };
}

/** The skin slug of a magnet skin cosmetic: `rusty-gold`. */
export function skinOf(name: string): string {
  return slugify(name);
}

/**
 * The texture sets of every paint (per vehicle) and every skin (per magnet), and the sticker
 * sheet, with what is missing.
 */
export function planCosmeticTextures(input: CosmeticPlanInput): CosmeticPlan {
  const sets: CosmeticSetJob[] = [];
  const missing: { id: string; reason: string }[] = [];
  const setFolder = (cosmeticFolder: string, base: CosmeticBase): string | undefined => {
    const directory = path.join(input.source, 'cosmetics', cosmeticFolder);
    const variant = path.join(directory, base.folder);
    if (input.exists(path.join(variant, `${cosmeticFolder}_albedo.png`))) return variant;
    return input.topBaseFolder(cosmeticFolder) === base.folder ? directory : undefined;
  };
  const add = (
    kind: CosmeticSetJob['kind'],
    set: string,
    cosmeticFolder: string,
    base: CosmeticBase,
  ) => {
    const id = `${kind}-${set}-${base.slot}`;
    const directory = setFolder(cosmeticFolder, base);
    const file = (map: CosmeticMap) =>
      directory === undefined ? '' : path.join(directory, `${cosmeticFolder}_${map}.png`);
    if (
      directory === undefined ||
      !(['albedo', 'normal', 'orm'] as const).every((map) => input.exists(file(map)))
    ) {
      missing.push({ id, reason: `No texture set of ${cosmeticFolder} for ${base.folder}.` });
      return;
    }
    const emissive = file('emissive');
    sets.push({
      kind,
      set,
      model: base.slot,
      sources: {
        albedo: file('albedo'),
        normal: file('normal'),
        orm: file('orm'),
        ...(input.exists(emissive) ? { emissive } : {}),
      },
    });
  };

  for (const cosmetic of input.cosmetics) {
    if (cosmetic.category === 'paint') {
      const paint = paintFinishOf(cosmetic.name);
      const base = input.vehicles.find((vehicle) => vehicle.slot === paint?.vehicle);
      if (paint === undefined || base === undefined) {
        missing.push({
          id: `cosmetic-${cosmetic.id}`,
          reason: `No vehicle model for ${cosmetic.name}.`,
        });
        continue;
      }
      add('paint', paint.finish, `vehicle-paint-finish-${paint.finish}`, base);
    } else if (cosmetic.category === 'magnetSkin') {
      const skin = skinOf(cosmetic.name);
      for (const magnet of input.magnets) add('skin', skin, `magnet-skin-${skin}`, magnet);
    }
  }

  const sheet = path.join(input.source, 'cosmetics', STICKER_SHEET_FOLDER);
  const sheetMap = (map: string) => path.join(sheet, `${STICKER_SHEET_FOLDER}_${map}.png`);
  const layout = path.join(sheet, `${STICKER_SHEET_FOLDER}_layout.json`);
  const stickerFiles = {
    albedo: sheetMap('albedo'),
    normal: sheetMap('normal'),
    orm: sheetMap('orm'),
  };
  const hasStickers = input.cosmetics.some((cosmetic) => cosmetic.category === 'sticker');
  const sheetReady = [...Object.values(stickerFiles), layout].every((file) => input.exists(file));
  if (hasStickers && !sheetReady) {
    missing.push({
      id: 'stickers',
      reason: `The sticker sheet ${STICKER_SHEET_FOLDER} or its layout is missing.`,
    });
  }
  return {
    sets,
    stickers: hasStickers && sheetReady ? { sources: stickerFiles, layout } : undefined,
    missing,
  };
}

/** The file of one map of a set below the public asset folder (with `/` separators). */
export function setFile(
  job: Pick<CosmeticSetJob, 'kind' | 'set' | 'model'>,
  map: CosmeticMap,
): string {
  return `cosmetics/${job.kind}/${job.set}/${job.model}-${map}.ktx2`;
}

export function stickerFile(map: 'albedo' | 'normal' | 'orm'): string {
  return `cosmetics/stickers/sheet-${map}.ktx2`;
}

/** One set as the game reads it: files below `/assets/`. */
export interface CosmeticSetFile {
  readonly set: string;
  readonly model: string;
  readonly albedo: string;
  readonly normal: string;
  readonly orm: string;
  readonly emissive?: string;
  readonly cacheKey: string;
}

export interface StickerDesignFile {
  /** The design's slug: `anchor-ring`. */
  readonly name: string;
  /** Its rectangle in the sheet, `[u0, v0, u1, v1]`, origin bottom left. */
  readonly uv: readonly [number, number, number, number];
  /** Width over height. */
  readonly aspect: number;
}

/** The generated list the game imports. */
export interface CosmeticTexturesFile {
  readonly version: number;
  readonly paints: readonly CosmeticSetFile[];
  readonly skins: readonly CosmeticSetFile[];
  readonly stickers?: {
    readonly albedo: string;
    readonly normal: string;
    readonly orm: string;
    readonly designs: readonly StickerDesignFile[];
    readonly cacheKey: string;
  };
}

/** The designs of the sticker sheet's layout file. */
export function readStickerDesigns(layoutFile: string): StickerDesignFile[] {
  const layout = JSON.parse(readFileSync(layoutFile, 'utf8')) as {
    stickers?: { name?: unknown; uv?: unknown; aspect?: unknown }[];
  };
  return (layout.stickers ?? []).flatMap(({ name, uv, aspect }) => {
    const rectangle =
      Array.isArray(uv) && uv.length === 4 && uv.every((value) => typeof value === 'number')
        ? (uv as [number, number, number, number])
        : undefined;
    if (typeof name !== 'string' || rectangle === undefined || typeof aspect !== 'number')
      return [];
    return [{ name, uv: rectangle, aspect }];
  });
}

export interface CosmeticContext {
  /** The public asset folder of the game. */
  readonly out: string;
  /** The generated JSON in the game's sources. */
  readonly generated: string;
  readonly toktx: Toktx;
  readonly runner: CommandRunner;
  readonly force: boolean;
  readonly log: (line: string) => void;
}

async function encodeFile(
  context: CosmeticContext,
  use: TextureUse,
  input: string,
  output: string,
): Promise<void> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'deeppull-cosmetic-'));
  try {
    const target = path.join(directory, 'output.ktx2');
    const result = await context.runner(context.toktx.path, toktxArguments(use, target, input));
    if (result.code !== 0) throw new Error(`toktx failed on ${input}: ${result.stderr.trim()}`);
    await writeIfChanged(output, new Uint8Array(await readFile(target)));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** The cache keys of the last run, by `<kind>|<set>|<model>`, from the generated JSON. */
async function previousKeys(generated: string): Promise<ReadonlyMap<string, string>> {
  const keys = new Map<string, string>();
  if (!existsSync(generated)) return keys;
  try {
    const parsed = JSON.parse(await readFile(generated, 'utf8')) as Partial<CosmeticTexturesFile>;
    for (const [kind, list] of [
      ['paint', parsed.paints],
      ['skin', parsed.skins],
    ] as const) {
      for (const entry of list ?? [])
        keys.set(`${kind}|${entry.set}|${entry.model}`, entry.cacheKey);
    }
    if (parsed.stickers !== undefined) keys.set('stickers', parsed.stickers.cacheKey);
  } catch {
    // A broken list only means every set is encoded again.
  }
  return keys;
}

async function keyOf(
  context: CosmeticContext,
  label: string,
  sources: readonly string[],
): Promise<string> {
  const hashes = await Promise.all(sources.map((file) => fileSha256(file)));
  return sha256(
    [`cosmetics|${COSMETIC_TEXTURES_VERSION}|${context.toktx.version}`, label, ...hashes].join('|'),
  );
}

/**
 * Encodes every set whose sources or settings changed (the generated JSON holds the key of the
 * last run) and writes the generated JSON.
 */
export async function runCosmeticTextures(
  context: CosmeticContext,
  plan: CosmeticPlan,
): Promise<CosmeticTexturesFile> {
  const previous = await previousKeys(context.generated);
  const lists: Record<'paint' | 'skin', CosmeticSetFile[]> = { paint: [], skin: [] };
  for (const job of plan.sets) {
    const maps = (Object.keys(job.sources) as CosmeticMap[]).sort();
    const sources = maps.map((map) => job.sources[map] ?? '');
    const key = await keyOf(
      context,
      `${job.kind}|${job.set}|${job.model}|${maps.join(',')}`,
      sources,
    );
    const outputs = maps.map((map) => path.join(context.out, ...setFile(job, map).split('/')));
    const current =
      !context.force &&
      previous.get(`${job.kind}|${job.set}|${job.model}`) === key &&
      outputs.every((file) => existsSync(file));
    if (current) {
      context.log(`cosmetic ${job.kind} ${job.set} on ${job.model}: unchanged`);
    } else {
      for (const [index, map] of maps.entries()) {
        await encodeFile(context, MAP_USE[map], sources[index] ?? '', outputs[index] ?? '');
      }
      context.log(`cosmetic ${job.kind} ${job.set} on ${job.model}: encoded`);
    }
    lists[job.kind].push({
      set: job.set,
      model: job.model,
      albedo: setFile(job, 'albedo'),
      normal: setFile(job, 'normal'),
      orm: setFile(job, 'orm'),
      ...(job.sources.emissive === undefined ? {} : { emissive: setFile(job, 'emissive') }),
      cacheKey: key,
    });
  }

  let stickers: CosmeticTexturesFile['stickers'];
  if (plan.stickers !== undefined) {
    const maps = ['albedo', 'normal', 'orm'] as const;
    const key = await keyOf(context, 'stickers', [
      ...maps.map((map) => plan.stickers?.sources[map] ?? ''),
      plan.stickers.layout,
    ]);
    const outputs = maps.map((map) => path.join(context.out, ...stickerFile(map).split('/')));
    if (
      !context.force &&
      previous.get('stickers') === key &&
      outputs.every((file) => existsSync(file))
    ) {
      context.log('cosmetic sticker sheet: unchanged');
    } else {
      for (const [index, map] of maps.entries()) {
        await encodeFile(context, MAP_USE[map], plan.stickers.sources[map], outputs[index] ?? '');
      }
      context.log('cosmetic sticker sheet: encoded');
    }
    stickers = {
      albedo: stickerFile('albedo'),
      normal: stickerFile('normal'),
      orm: stickerFile('orm'),
      designs: readStickerDesigns(plan.stickers.layout),
      cacheKey: key,
    };
  }

  const sort = (list: CosmeticSetFile[]) =>
    [...list].sort((a, b) => a.set.localeCompare(b.set) || a.model.localeCompare(b.model));
  const file: CosmeticTexturesFile = {
    version: COSMETIC_TEXTURES_VERSION,
    paints: sort(lists.paint),
    skins: sort(lists.skin),
    ...(stickers === undefined ? {} : { stickers }),
  };
  await writeIfChanged(context.generated, await formatJson(file));
  return file;
}
