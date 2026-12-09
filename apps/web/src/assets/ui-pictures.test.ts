import {
  COSMETIC_SLOTS,
  CONTAINER_CONTENTS,
  CONTAINERS,
  COSMETICS,
  DIRECT_ITEMS,
  HAZARDS,
  LAKES,
  SHOP_ITEMS,
  TOOL_CLASSES,
  lakeLocationSlug,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { WILDLIFE_SPECIES } from '../knowledge/wildlife.ts';
import { slotView } from '../screens/wardrobe/slot-look.ts';
import generated from './icons.generated.json' with { type: 'json' };
import {
  catalogThumbnail,
  cosmeticThumbnail,
  lakeThumbnail,
  magnetThumbnail,
  shopItemThumbnail,
  speciesThumbnail,
  type Thumbnail,
} from './icons.ts';
import { AWAITING_ART_CODES } from './awaiting-art.ts';
import { MODEL_SLOTS, locationAvailable, type LocationSlug } from './manifest.ts';

/**
 * The guard of the developer's rule "nothing is listed without an asset": every game data entry
 * a list row or tile shows with a picture has a rendered icon in the pipeline's icon index and a
 * shipped model behind it in the model manifest. It reads the two generated lists
 * (`icons.generated.json`, `available-models.generated.json`), never the untracked public folder,
 * so it runs the same in CI. Paint finishes and magnet skins are texture sets: their model is the
 * base they are made for. Stickers are designs of the sticker sheet, a decal texture with no model
 * of its own: their icon alone is checked.
 */

const ICON_GROUPS: ReadonlyMap<string, string> = new Map(
  generated.icons.map((icon) => [icon.id, icon.group]),
);

const AVAILABLE_MODELS: ReadonlySet<string> = new Set(
  MODEL_SLOTS.filter((slot) => slot.available).map((slot) => slot.id),
);

/** The icon id of a picture, from its file name `<group>/<id>-<width>.webp`. */
function iconIdOf(picture: Thumbnail): string {
  const match = /\/assets\/icons\/[^/]+\/(.+)-\d+\.webp$/.exec(picture.src);
  if (match?.[1] === undefined) throw new Error(`Not an icon file: ${picture.src}`);
  return match[1];
}

/** What stands behind an icon: a model slot, a location, or the sticker sheet. */
type Source =
  | { readonly kind: 'model'; readonly id: string }
  | { readonly kind: 'location'; readonly slug: LocationSlug }
  | { readonly kind: 'decal' };

const SKIN_BASE = 'magnet-class-1-level-3';
/** A paint icon is its finish on the vehicle it is sold for: `paint-metallic-pickup`. */
const PAINT_ICON = /^paint-(?:solid-color|metallic|pattern)-(.+)$/;

function sourceOf(iconId: string): Source {
  const paintedVehicle = PAINT_ICON.exec(iconId)?.[1];
  if (paintedVehicle !== undefined) return { kind: 'model', id: paintedVehicle };
  if (iconId.startsWith('skin-')) return { kind: 'model', id: SKIN_BASE };
  if (iconId.startsWith('sticker-')) return { kind: 'decal' };
  const lake = LAKES.find((entry) => iconId === `lake-${lakeLocationSlug(entry.id)}`);
  if (lake !== undefined) return { kind: 'location', slug: lakeLocationSlug(lake.id) };
  return { kind: 'model', id: iconId };
}

/** Fails unless the picture exists, is in the icon index, and its source asset ships. */
function expectAsset(picture: Thumbnail | undefined, what: string): void {
  expect(picture, `${what} has no picture`).toBeDefined();
  if (picture === undefined) return;
  const id = iconIdOf(picture);
  expect(ICON_GROUPS.has(id), `${what}: icon ${id} is not in the icon index`).toBe(true);
  const source = sourceOf(id);
  if (source.kind === 'model') {
    expect(AVAILABLE_MODELS.has(source.id), `${what}: model ${source.id} does not ship`).toBe(true);
  } else if (source.kind === 'location') {
    expect(locationAvailable(source.slug), `${what}: location ${source.slug}`).toBe(true);
  }
}

describe('every listed thing has its asset and its picture', () => {
  it('everything the counters sell', () => {
    for (const item of SHOP_ITEMS) expectAsset(shopItemThumbnail(item), item.label);
  });

  it('every cosmetic, worn or empty, in every wardrobe slot', () => {
    for (const cosmetic of COSMETICS) expectAsset(cosmeticThumbnail(cosmetic), cosmetic.name);
    for (const slot of COSMETIC_SLOTS) {
      expectAsset(slotView(slot, 0).picture, `empty wardrobe slot ${slot.slot}`);
    }
  });

  it('every catch, container, hazard, and content of the inventory and the museum', () => {
    for (const entry of [...DIRECT_ITEMS, ...CONTAINERS, ...HAZARDS, ...CONTAINER_CONTENTS]) {
      // Items whose art is still to be made (ADR 0022) show the set icon until it ships.
      if (AWAITING_ART_CODES.has(entry.code)) continue;
      expectAsset(catalogThumbnail(entry.code), `${entry.code} ${entry.name}`);
    }
  });

  it('every magnet level, lake, and animal of the journal', () => {
    for (const toolClass of TOOL_CLASSES) {
      for (const level of [1, 2, 3]) {
        expectAsset(magnetThumbnail(toolClass, level), `magnet ${toolClass}.${level}`);
      }
    }
    for (const lake of LAKES) expectAsset(lakeThumbnail(lake.id), lake.name);
    // Fireflies are lights, not a model: the journal shows them by an icon of the set.
    for (const species of WILDLIFE_SPECIES.filter((entry) => entry !== 'fireflies')) {
      expectAsset(speciesThumbnail(species), species);
    }
  });
});
