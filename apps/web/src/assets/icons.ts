import {
  COSMETICS,
  SKU_FAMILY,
  lakeLocationSlug,
  type Cosmetic,
  type LakeId,
  type ShopItem,
  type ToolClass,
} from '@deeppull/game-data';

import type { SpeciesId } from '../knowledge/wildlife.ts';
import generated from './icons.generated.json' with { type: 'json' };
import { assetUrl, catalogModelId } from './manifest.ts';

/**
 * The UI thumbnails: a rendered picture of every public catalog thing the lists name (vehicles,
 * magnets, cables, tools, catches, containers, contents, cosmetics, animals) and a view of each
 * lake. `tools/asset-pipeline` renders them (`pnpm --filter @deeppull/asset-pipeline icons`)
 * into `/assets/icons/<group>/<id>-<width>.webp` and lists them in `icons.generated.json`, which
 * this module reads. A thing without a picture gets undefined, and its row shows an icon of the
 * set instead. The pictures are never part of the world's start set: an `<img>` loads them
 * lazily when its list is on screen.
 *
 * Only public catalog data picks a picture. A screen asks for the picture of what it already
 * names as text, so a thumbnail never says more than the row does.
 */

export interface Thumbnail {
  /** The smallest file, for browsers without `srcset`. */
  readonly src: string;
  /** Every file with its width. */
  readonly srcSet: string;
  /** `wide` (4:3) for places, `square` for things. */
  readonly shape: 'square' | 'wide';
}

interface GeneratedIcon {
  readonly id: string;
  readonly group: string;
  readonly widths: readonly number[];
  readonly aspect: number;
}

const ICONS: ReadonlyMap<string, GeneratedIcon> = new Map(
  (generated.icons as readonly GeneratedIcon[]).map((icon) => [icon.id, icon]),
);

/** Every icon id with a picture. */
export const ICON_IDS: readonly string[] = [...ICONS.keys()];

/** The picture of an icon id, or undefined when the pipeline has not drawn it. */
export function thumbnailOf(id: string): Thumbnail | undefined {
  const icon = ICONS.get(id);
  if (icon === undefined || icon.widths.length === 0) return undefined;
  const file = (width: number) => assetUrl(`/assets/icons/${icon.group}/${id}-${width}.webp`);
  const smallest = icon.widths[0] ?? 0;
  return {
    src: file(smallest),
    srcSet: icon.widths.map((width) => `${file(width)} ${width}w`).join(', '),
    shape: icon.aspect > 1.05 ? 'wide' : 'square',
  };
}

/** The model slot of each vehicle class. */
const VEHICLE_ICONS: Readonly<Record<ToolClass, string>> = {
  1: 'starter-car',
  2: 'pickup',
  3: 'heavy-truck',
  4: 'crane-truck',
};

/** Cable levels: the hand rope comes with the kit, then the winch cable, then the crane cable. */
const CABLE_ICONS: Readonly<Record<number, string>> = {
  1: 'rope-hand',
  2: 'cable-winch',
  3: 'cable-crane',
};

/** Magnet and cargo SKUs index `(class - 1) * 4 + level` (`@deeppull/game-data` shop.ts). */
const LEVEL_SLOTS = 4;

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function vehicleThumbnail(vehicleClass: ToolClass): Thumbnail | undefined {
  return thumbnailOf(VEHICLE_ICONS[vehicleClass]);
}

export function magnetThumbnail(toolClass: ToolClass, level: number): Thumbnail | undefined {
  return thumbnailOf(`magnet-class-${toolClass}-level-${level}`);
}

/** The cable of a level: the hand rope, the winch cable, or the crane cable. */
export function cableThumbnail(level: number): Thumbnail | undefined {
  const id = CABLE_ICONS[level];
  return id === undefined ? undefined : thumbnailOf(id);
}

export function detectorThumbnail(level: number): Thumbnail | undefined {
  return thumbnailOf(`detector-level-${level}`);
}

export function bombKitThumbnail(): Thumbnail | undefined {
  return thumbnailOf('bomb-kit');
}

/** A lake as its view from the fishing spot. */
export function lakeThumbnail(lakeId: LakeId): Thumbnail | undefined {
  return thumbnailOf(`lake-${lakeLocationSlug(lakeId)}`);
}

/** A catch item, container, hazard, or container content by its catalog code. */
export function catalogThumbnail(catalogCode: number): Thumbnail | undefined {
  return thumbnailOf(catalogModelId(catalogCode));
}

/**
 * A cosmetic: a wearable by its own model, a paint finish on the vehicle it is sold for (each
 * finish is a texture set per vehicle, `paint-metallic-pickup`), a magnet skin on the rope magnet it was made for, a sticker as its
 * own design cut from the sticker sheet (`sticker-anchor-ring` for `Anchor Ring sticker`).
 */
export function cosmeticThumbnail(cosmetic: Cosmetic): Thumbnail | undefined {
  switch (cosmetic.category) {
    case 'hat':
    case 'vest':
    case 'boots':
      return thumbnailOf(`cosmetic-${String(cosmetic.id).padStart(3, '0')}`);
    case 'paint': {
      const [, finish, vehicle] = /^(.+) paint \((.+)\)$/.exec(cosmetic.name) ?? [];
      return finish === undefined || vehicle === undefined
        ? undefined
        : thumbnailOf(`paint-${slug(finish)}-${slug(vehicle)}`);
    }
    case 'magnetSkin':
      return thumbnailOf(`skin-${slug(cosmetic.name)}`);
    case 'sticker': {
      const design = /^(.+) sticker$/.exec(cosmetic.name)?.[1];
      return design === undefined ? undefined : thumbnailOf(`sticker-${slug(design)}`);
    }
  }
}

/** A species of the wildlife journal. Fireflies are lights, not a model. */
export function speciesThumbnail(species: SpeciesId): Thumbnail | undefined {
  return species === 'fireflies' ? undefined : thumbnailOf(species);
}

/** What a shop row sells, as the picture of the thing it buys or upgrades. */
export function shopItemThumbnail(item: ShopItem): Thumbnail | undefined {
  const { index } = item;
  const classOf = (value: number) => (Math.floor(value / LEVEL_SLOTS) + 1) as ToolClass;
  switch (item.family) {
    case SKU_FAMILY.magnet:
      return magnetThumbnail(classOf(index), index % LEVEL_SLOTS);
    case SKU_FAMILY.vehicle:
    case SKU_FAMILY.fuel:
      return vehicleThumbnail(index as ToolClass);
    case SKU_FAMILY.cable:
      return cableThumbnail(index);
    case SKU_FAMILY.cargo:
      return vehicleThumbnail(classOf(index));
    case SKU_FAMILY.detector:
      return detectorThumbnail(index);
    case SKU_FAMILY.bombKit:
      return bombKitThumbnail();
    case SKU_FAMILY.cosmetic: {
      const cosmetic = COSMETICS.find((candidate) => candidate.id === index);
      return cosmetic === undefined ? undefined : cosmeticThumbnail(cosmetic);
    }
  }
}
