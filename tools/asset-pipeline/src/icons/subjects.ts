import path from 'node:path';

import { slugify, type SourceAsset } from '../catalog.ts';
import type { ModelSlotRef } from '../web-manifest.ts';

/**
 * What the UI thumbnails show and how each one is framed (the "icon rendering" of the asset
 * pipeline, CLAUDE.md section 3.4). The game's lists name public catalog things: vehicles,
 * magnets, cables, tools, catch items, containers, hazards, container contents, wearable
 * cosmetics, paint finishes, magnet skins, stickers, animals, and the lakes. Each gets one
 * picture, rendered in Blender from the same source the model ships from: `render-icons.py`
 * draws models and lakes, `render-decals.py` draws a design of the sticker sheet. The web
 * reads the list the pipeline writes (`apps/web/src/assets/icons.generated.json`) and decides
 * which picture a row shows (`apps/web/src/assets/icons.ts`).
 */

/** A studio camera: azimuth from the model's front toward its left side, in degrees. */
export interface StudioCamera {
  readonly azimuth: number;
  readonly elevation: number;
  /** Focal length in millimeters on a 36 mm wide sensor. */
  readonly lens: number;
  /** Free border on each side, as a share of the picture. */
  readonly margin: number;
  /**
   * Turns the picture counterclockwise about the view axis, in degrees (default 0), so a long
   * subject seen from the side lies across the diagonal of the square.
   */
  readonly roll?: number;
}

/**
 * A lift of the studio light for one subject the shared studio draws too dark to read on the
 * UI's dark panels. Every field is optional: exposure in stops (default 0), the others scale
 * the key, fill, and rim lamps (default 1).
 */
export interface IconLight {
  readonly exposure?: number;
  readonly key?: number;
  readonly fill?: number;
  readonly rim?: number;
}

/** A lake camera: eye and target as offsets from the fishing spot, in the location's frame. */
export interface LakeCamera {
  readonly lens: number;
  /** Blender axes: +Y back toward the landing, -Y across the water, +Z up. */
  readonly eye: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly sunAzimuth: number;
  readonly sunElevation: number;
}

export interface ModelIconJob {
  readonly kind: 'model';
  readonly id: string;
  /** Folder below `icons/`. */
  readonly group: string;
  readonly source: string;
  readonly camera: StudioCamera;
  /** Pixel size of the largest picture. */
  readonly size: readonly [number, number];
  /** Name endings of objects to leave out with their children: `_defused`. */
  readonly hide?: readonly string[];
  /** An action of the armature, drawn at its first frame. */
  readonly pose?: string;
  /** A light lift for a subject that reads too dark. */
  readonly light?: IconLight;
  /** A texture set that replaces the model's own (paint finishes, magnet skins). */
  readonly textures?: {
    readonly albedo: string;
    readonly normal: string;
    readonly orm: string;
    readonly emissive?: string;
  };
}

export interface LakeIconJob {
  readonly kind: 'lake';
  readonly id: string;
  readonly group: 'lakes';
  readonly ground: string;
  readonly layout: string;
  /** Source GLB of every asset the layout places, by asset id. */
  readonly parts: Readonly<Record<string, string>>;
  /** Linear color of the open country around the location disc. */
  readonly outerGround: readonly [number, number, number];
  readonly camera: LakeCamera;
  readonly size: readonly [number, number];
}

/** The texture set of a decal sheet: the albedo's alpha is the die cut. */
export interface DecalTextures {
  readonly albedo: string;
  readonly normal: string;
  readonly orm: string;
}

/** One design of a decal sheet (the stickers), drawn as a flat die-cut decal in the studio. */
export interface DecalIconJob {
  readonly kind: 'decal';
  readonly id: string;
  readonly group: 'cosmetics';
  readonly textures: DecalTextures;
  /** The design's rectangle in the sheet: `[u0, v0, u1, v1]`, origin bottom left. */
  readonly uv: readonly [number, number, number, number];
  /** Width over height of the design. */
  readonly aspect: number;
  readonly camera: StudioCamera;
  readonly size: readonly [number, number];
}

export type IconJob = ModelIconJob | LakeIconJob | DecalIconJob;

/** One design of the sticker sheet, as its layout file lists it. */
export interface StickerCell {
  /** The design's slug: `anchor-ring`. */
  readonly name: string;
  readonly uv: readonly [number, number, number, number];
  readonly aspect: number;
}

/** Pixel sizes: the largest is rendered, the others are scaled from it (2x and 1x density). */
export const ICON_SQUARE: readonly [number, number] = [256, 256];
/** Lakes are landscapes, 4:3. */
export const ICON_WIDE: readonly [number, number] = [256, 192];
/** Scales written from the rendered picture, largest first. */
export const ICON_SCALES: readonly number[] = [1, 0.5];
/** WebP quality of every picture. */
export const ICON_QUALITY = 80;

const OBJECT: StudioCamera = { azimuth: 35, elevation: 24, lens: 50, margin: 0.06 };
const VEHICLE: StudioCamera = { azimuth: 38, elevation: 18, lens: 50, margin: 0.05 };
const ANIMAL: StudioCamera = { azimuth: 55, elevation: 12, lens: 50, margin: 0.06 };
/** A sticker stands almost face on, turned a little so the vinyl catches the light. */
export const STICKER_CAMERA: StudioCamera = { azimuth: 16, elevation: 12, lens: 50, margin: 0.08 };

/** The camera per model group: one focal length and view per category, so a list reads even. */
export const GROUP_CAMERAS: Readonly<Record<string, StudioCamera>> = {
  vehicles: VEHICLE,
  magnets: OBJECT,
  tools: OBJECT,
  items: OBJECT,
  containers: OBJECT,
  hazards: OBJECT,
  contents: OBJECT,
  cosmetics: OBJECT,
  animals: ANIMAL,
};

/** How one listed model departs from its group's studio picture. */
export interface IconOverride {
  /** Replaces these fields of the group camera. */
  readonly camera?: Partial<StudioCamera>;
  /** Name endings of objects to leave out with their children. */
  readonly hide?: readonly string[];
  readonly light?: IconLight;
}

/**
 * Subjects that do not read at 256 and 128 px on the dark UI panels with their group's view.
 * Long, thin finds lying flat are seen from above with the long axis across the diagonal of the
 * square (an azimuth whose tangent is one over the sine of the elevation turns a bar along X to
 * 45 degrees); a pale silt drift that reads as a grey disc beside the find is left out of the
 * picture (the model in the game keeps it); a black or dark rusted subject gets a light lift.
 */
export const ICON_OVERRIDES: Readonly<Record<string, IconOverride>> = {
  // Rock Drill Bit: from the bit end with a wide lens, so the forged chisel flares toward the eye.
  'item-069': {
    camera: { azimuth: -60, elevation: 38, lens: 30, margin: 0.04 },
    hide: ['_silt_LOD0'],
  },
  // Park Bench Frame: nearly end on, so the scrolled cast ends fill the picture; a lift for
  // the dark green paint.
  'item-078': {
    camera: { azimuth: 55, elevation: 14, margin: 0.04 },
    light: { exposure: 0.7, rim: 1.6 },
  },
  // Magnetite Chunk: black ore; a strong rim outlines its faces and edges.
  'item-087': { light: { exposure: 1, fill: 2, rim: 5 } },
  // Old Revolver, Flintlock Pistol: a little higher, without the silt disc under them.
  'item-092': { camera: { elevation: 40, margin: 0.05 }, hide: ['_silt_LOD0'] },
  'item-097': { camera: { elevation: 40, margin: 0.05 }, hide: ['_silt_LOD0'] },
  // Medieval Sword, Cavalry Sabre: from above across the diagonal, hilt at the lower left.
  'item-098': {
    camera: { azimuth: -49, elevation: 60, margin: 0.04 },
    hide: ['_silt_LOD0'],
  },
  'item-099': {
    camera: { azimuth: -49, elevation: 60, margin: 0.04 },
    hide: ['_silt_LOD0'],
  },
  // Roman Mason's Hammer: low from the front, so the square eye shows through the head, rolled
  // across the diagonal, with a lift for the dark crust (the silt in the eye left out).
  'item-100': {
    camera: { azimuth: -15, elevation: 8, roll: 30, margin: 0.05 },
    hide: ['_silt_LOD0'],
    light: { exposure: 1, rim: 3 },
  },
};

/** Named slots that never appear in a list: the traffic of the roads. */
const NOT_LISTED: ReadonlySet<string> = new Set([
  'ambient-car-1',
  'ambient-car-2',
  'ambient-car-3',
]);

const SUNNY = { sunAzimuth: 140, sunElevation: 40 } as const;

/** The view of each lake: from behind the fishing spot, up high, across the water. */
export const LAKE_CAMERAS: Readonly<Record<string, LakeCamera>> = {
  'village-pond': { lens: 30, eye: [0, 22, 14], target: [0, -28, -2], ...SUNNY },
  'forest-lake': { lens: 30, eye: [0, 22, 16], target: [0, -30, -2], ...SUNNY },
  // The river runs along X: the view follows it downstream past the dock.
  'city-river': { lens: 30, eye: [24, 22, 16], target: [-28, -14, -3], ...SUNNY },
  'quarry-lake': { lens: 30, eye: [0, 24, 18], target: [0, -28, -3], ...SUNNY },
};

/** Linear grass color of the open country around each location disc. */
const OUTER_GROUND: readonly [number, number, number] = [0.16, 0.2, 0.08];

/** The cosmetic data the subjects are built from. */
export interface IconCosmetic {
  readonly id: number;
  readonly name: string;
  readonly category: string;
}

/** A lake id of `@deeppull/game-data`. */
export type IconLakeId = 1 | 2 | 3 | 4;

export interface IconLake {
  readonly id: IconLakeId;
  readonly name: string;
}

export interface IconGameData {
  readonly COSMETICS: readonly IconCosmetic[];
  readonly LAKES: readonly IconLake[];
  readonly lakeLocationSlug: (lakeId: IconLakeId) => string;
}

export interface IconPlanInput {
  /** The Blender output root, `assets-src/asset for game`. */
  readonly source: string;
  readonly slots: readonly ModelSlotRef[];
  /** The asset id that fills each slot, from the mapping. */
  readonly sourceOfSlot: ReadonlyMap<string, string>;
  readonly assetsById: ReadonlyMap<string, SourceAsset>;
  readonly gameData: IconGameData;
  /** True when a file exists. */
  readonly exists: (file: string) => boolean;
  /** Reads a location layout's placed asset ids. */
  readonly placedAssets: (layoutFile: string) => readonly string[];
  /** Reads the designs of the sticker sheet's layout file. */
  readonly stickerCells: (layoutFile: string) => readonly StickerCell[];
}

export interface IconPlan {
  readonly jobs: readonly IconJob[];
  /** Subjects that cannot be drawn yet, with the reason. */
  readonly missing: readonly { readonly id: string; readonly reason: string }[];
}

export function sourceGlbOf(source: string, asset: SourceAsset): string {
  return path.join(source, asset.category, asset.slug, `${asset.slug}.glb`);
}

/**
 * The icon id of a paint finish on the vehicle it is sold for: `paint-metallic-pickup` for
 * `Metallic paint (Pickup)`. The vehicle part is the vehicle's model slot.
 */
export function paintIconId(cosmeticName: string): string | undefined {
  const match = /^(.+) paint \((.+)\)$/.exec(cosmeticName);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  return `paint-${slugify(match[1])}-${slugify(match[2])}`;
}

/** The model slot a paint is drawn on: `pickup` for `Metallic paint (Pickup)`. */
function paintVehicleSlot(cosmeticName: string): string | undefined {
  const vehicle = /^.+ paint \((.+)\)$/.exec(cosmeticName)?.[1];
  return vehicle === undefined ? undefined : slugify(vehicle);
}

/** The finish part of a paint cosmetic: `metallic` for `Metallic paint (Pickup)`. */
function paintFinishSlug(cosmeticName: string): string | undefined {
  const finish = /^(.+) paint \(.+\)$/.exec(cosmeticName)?.[1];
  return finish === undefined ? undefined : slugify(finish);
}

/** The icon id of a magnet skin: `skin-neon`. */
export function skinIconId(cosmeticName: string): string {
  return `skin-${slugify(cosmeticName)}`;
}

/** The icon id of a sticker: `sticker-anchor-ring` for `Anchor Ring sticker`. */
export function stickerIconId(cosmeticName: string): string | undefined {
  const match = /^(.+) sticker$/.exec(cosmeticName);
  return match?.[1] === undefined ? undefined : `sticker-${slugify(match[1])}`;
}

/** The asset folder of the sticker sheet (C-191) below `cosmetics/`. */
export const STICKER_SHEET = 'vehicle-stickers-8-designs';

/** The icon id of a lake: `lake-forest-lake`. */
export function lakeIconId(locationSlug: string): string {
  return `lake-${locationSlug}`;
}

/** The magnet a skin icon is shown on, by its manifest slot (the skins were authored on it). */
const SKIN_BASE_SLOT = 'magnet-class-1-level-3';

/** Every icon the game's lists can show, with what draws it. */
export function planIcons(input: IconPlanInput): IconPlan {
  const jobs: IconJob[] = [];
  const missing: { id: string; reason: string }[] = [];
  const glbOfSlot = (slotId: string): string | undefined => {
    const assetId = input.sourceOfSlot.get(slotId);
    const asset = assetId === undefined ? undefined : input.assetsById.get(assetId);
    if (asset === undefined) return undefined;
    const file = sourceGlbOf(input.source, asset);
    return input.exists(file) ? file : undefined;
  };

  for (const slot of input.slots) {
    const camera = GROUP_CAMERAS[slot.group];
    if (camera === undefined || NOT_LISTED.has(slot.id)) continue;
    const file = glbOfSlot(slot.id);
    if (file === undefined) {
      missing.push({ id: slot.id, reason: 'No source GLB fills this model slot yet.' });
      continue;
    }
    const override = ICON_OVERRIDES[slot.id];
    const hide = [...(slot.group === 'hazards' ? ['_defused'] : []), ...(override?.hide ?? [])];
    jobs.push({
      kind: 'model',
      id: slot.id,
      group: slot.group,
      source: file,
      camera: { ...camera, ...override?.camera },
      size: ICON_SQUARE,
      ...(hide.length > 0 ? { hide } : {}),
      ...(slot.group === 'animals' ? { pose: 'idle' } : {}),
      ...(override?.light === undefined ? {} : { light: override.light }),
    });
  }

  // Paint finishes and magnet skins are texture sets of a base model (no model of their own). A
  // paint is drawn on the vehicle it is sold for: its set on that vehicle lies in
  // `<cosmetic folder>/<vehicle asset folder>/`, or at the top of the cosmetic folder for the
  // vehicle the finish was authored on, as the cosmetic texture step reads them.
  const materialJobs = new Map<string, { base: string; folder: string; vehicle: boolean }>();
  for (const cosmetic of input.gameData.COSMETICS) {
    if (cosmetic.category === 'paint') {
      const id = paintIconId(cosmetic.name);
      const base = paintVehicleSlot(cosmetic.name);
      const finish = paintFinishSlug(cosmetic.name);
      if (id === undefined || base === undefined || finish === undefined) {
        missing.push({ id: `cosmetic-${cosmetic.id}`, reason: 'The paint name names no finish.' });
        continue;
      }
      materialJobs.set(id, { base, folder: `vehicle-paint-finish-${finish}`, vehicle: true });
    } else if (cosmetic.category === 'magnetSkin') {
      const id = skinIconId(cosmetic.name);
      materialJobs.set(id, {
        base: SKIN_BASE_SLOT,
        folder: `magnet-skin-${id.slice('skin-'.length)}`,
        vehicle: false,
      });
    }
  }
  for (const [id, { base, folder, vehicle }] of materialJobs) {
    const model = glbOfSlot(base);
    const assetId = input.sourceOfSlot.get(base);
    const baseFolder = assetId === undefined ? undefined : input.assetsById.get(assetId)?.slug;
    const top = path.join(input.source, 'cosmetics', folder);
    const variant = baseFolder === undefined ? undefined : path.join(top, baseFolder);
    const directory =
      variant !== undefined && input.exists(path.join(variant, `${folder}_albedo.png`))
        ? variant
        : top;
    const map = (suffix: string) => path.join(directory, `${folder}_${suffix}.png`);
    if (model === undefined || !['albedo', 'normal', 'orm'].every((s) => input.exists(map(s)))) {
      missing.push({
        id,
        reason: `The texture set ${folder} or its base model ${base} is missing.`,
      });
      continue;
    }
    const emissive = map('emissive');
    jobs.push({
      kind: 'model',
      id,
      group: 'cosmetics',
      source: model,
      camera: vehicle ? VEHICLE : OBJECT,
      size: ICON_SQUARE,
      textures: {
        albedo: map('albedo'),
        normal: map('normal'),
        orm: map('orm'),
        ...(input.exists(emissive) ? { emissive } : {}),
      },
    });
  }

  // Stickers are designs of one decal sheet: each is drawn from its own cell of the sheet.
  const stickers = input.gameData.COSMETICS.filter((cosmetic) => cosmetic.category === 'sticker');
  if (stickers.length > 0) {
    const directory = path.join(input.source, 'cosmetics', STICKER_SHEET);
    const map = (suffix: string) => path.join(directory, `${STICKER_SHEET}_${suffix}.png`);
    const layout = path.join(directory, `${STICKER_SHEET}_layout.json`);
    const sheet = [map('albedo'), map('normal'), map('orm'), layout].every((file) =>
      input.exists(file),
    );
    const cells = sheet ? input.stickerCells(layout) : [];
    for (const cosmetic of stickers) {
      const id = stickerIconId(cosmetic.name);
      const cell =
        id === undefined
          ? undefined
          : cells.find((candidate) => `sticker-${candidate.name}` === id);
      if (id === undefined || cell === undefined) {
        missing.push({
          id: id ?? `cosmetic-${cosmetic.id}`,
          reason: sheet
            ? `The sticker sheet ${STICKER_SHEET} has no design for ${cosmetic.name}.`
            : `The sticker sheet ${STICKER_SHEET} or its layout is missing.`,
        });
        continue;
      }
      jobs.push({
        kind: 'decal',
        id,
        group: 'cosmetics',
        textures: { albedo: map('albedo'), normal: map('normal'), orm: map('orm') },
        uv: cell.uv,
        aspect: cell.aspect,
        camera: STICKER_CAMERA,
        size: ICON_SQUARE,
      });
    }
  }

  for (const lake of input.gameData.LAKES) {
    const slug = input.gameData.lakeLocationSlug(lake.id);
    const id = lakeIconId(slug);
    const folder = path.join(input.source, 'water-scenes', slug);
    const ground = path.join(folder, `${slug}.glb`);
    const layout = path.join(folder, 'layout.json');
    const camera = LAKE_CAMERAS[slug];
    if (camera === undefined) {
      missing.push({ id, reason: `No camera is set for the location ${slug}.` });
      continue;
    }
    if (!input.exists(ground) || !input.exists(layout)) {
      missing.push({ id, reason: `The location ${slug} has no ground GLB or layout yet.` });
      continue;
    }
    const parts: Record<string, string> = {};
    for (const assetId of input.placedAssets(layout)) {
      const asset = input.assetsById.get(assetId);
      const file = asset === undefined ? undefined : sourceGlbOf(input.source, asset);
      if (file !== undefined && input.exists(file)) parts[assetId] = file;
    }
    jobs.push({
      kind: 'lake',
      id,
      group: 'lakes',
      ground,
      layout,
      parts,
      outerGround: OUTER_GROUND,
      camera,
      size: ICON_WIDE,
    });
  }

  return { jobs, missing };
}

/** The input files of a job, whose bytes decide whether it must be drawn again. */
export function jobInputs(job: IconJob): string[] {
  if (job.kind === 'lake') return [job.ground, job.layout, ...Object.values(job.parts).sort()];
  if (job.kind === 'decal') return [job.textures.albedo, job.textures.normal, job.textures.orm];
  return [job.source, ...(job.textures === undefined ? [] : Object.values(job.textures))];
}

/** The pixel sizes a job writes, largest first. */
export function jobSizes(job: IconJob): { readonly width: number; readonly height: number }[] {
  return ICON_SCALES.map((scale) => ({
    width: Math.round(job.size[0] * scale),
    height: Math.round(job.size[1] * scale),
  }));
}

/** The file a job writes for one width: `<out>/icons/<group>/<id>-<width>.webp`. */
export function iconFile(iconsDir: string, job: Pick<IconJob, 'group' | 'id'>, width: number) {
  return path.join(iconsDir, job.group, `${job.id}-${width}.webp`);
}
