import path from 'node:path';

import { slugify, type SourceAsset } from '../catalog.ts';
import type { ModelSlotRef } from '../web-manifest.ts';

/**
 * What the UI thumbnails show and how each one is framed (the "icon rendering" of the asset
 * pipeline, CLAUDE.md section 3.4). The game's lists name public catalog things: vehicles,
 * magnets, cables, tools, catch items, containers, hazards, container contents, wearable
 * cosmetics, paint finishes, magnet skins, animals, and the lakes. Each gets one picture,
 * rendered in Blender by `render-icons.py` from the same source the model ships from. The web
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

export type IconJob = ModelIconJob | LakeIconJob;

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
}

export interface IconPlan {
  readonly jobs: readonly IconJob[];
  /** Subjects that cannot be drawn yet, with the reason. */
  readonly missing: readonly { readonly id: string; readonly reason: string }[];
}

export function sourceGlbOf(source: string, asset: SourceAsset): string {
  return path.join(source, asset.category, asset.slug, `${asset.slug}.glb`);
}

/** The icon id of a paint finish: `paint-metallic` for `Metallic paint (Pickup)`. */
export function paintIconId(cosmeticName: string): string | undefined {
  const match = /^(.+) paint \(.+\)$/.exec(cosmeticName);
  return match?.[1] === undefined ? undefined : `paint-${slugify(match[1])}`;
}

/** The icon id of a magnet skin: `skin-neon`. */
export function skinIconId(cosmeticName: string): string {
  return `skin-${slugify(cosmeticName)}`;
}

/** The icon id of a lake: `lake-forest-lake`. */
export function lakeIconId(locationSlug: string): string {
  return `lake-${locationSlug}`;
}

/** The model a material cosmetic is shown on, by its manifest slot. */
const PAINT_BASE_SLOT = 'starter-car';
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
    jobs.push({
      kind: 'model',
      id: slot.id,
      group: slot.group,
      source: file,
      camera,
      size: ICON_SQUARE,
      ...(slot.group === 'hazards' ? { hide: ['_defused'] } : {}),
      ...(slot.group === 'animals' ? { pose: 'idle' } : {}),
    });
  }

  // Paint finishes and magnet skins are texture sets of a base model (no model of their own).
  const materialJobs = new Map<string, { base: string; folder: string }>();
  for (const cosmetic of input.gameData.COSMETICS) {
    if (cosmetic.category === 'paint') {
      const id = paintIconId(cosmetic.name);
      if (id === undefined) {
        missing.push({ id: `cosmetic-${cosmetic.id}`, reason: 'The paint name names no finish.' });
        continue;
      }
      materialJobs.set(id, {
        base: PAINT_BASE_SLOT,
        folder: `vehicle-paint-finish-${id.slice('paint-'.length)}`,
      });
    } else if (cosmetic.category === 'magnetSkin') {
      const id = skinIconId(cosmetic.name);
      materialJobs.set(id, {
        base: SKIN_BASE_SLOT,
        folder: `magnet-skin-${id.slice('skin-'.length)}`,
      });
    }
  }
  for (const [id, { base, folder }] of materialJobs) {
    const model = glbOfSlot(base);
    const directory = path.join(input.source, 'cosmetics', folder);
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
      camera: base === PAINT_BASE_SLOT ? VEHICLE : OBJECT,
      size: ICON_SQUARE,
      textures: {
        albedo: map('albedo'),
        normal: map('normal'),
        orm: map('orm'),
        ...(input.exists(emissive) ? { emissive } : {}),
      },
    });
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
