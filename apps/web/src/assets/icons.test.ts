import {
  CONTAINER_CONTENTS,
  CONTAINERS,
  COSMETICS,
  DIRECT_ITEMS,
  HAZARDS,
  LAKES,
  SHOP_ITEMS,
  SKU_FAMILY,
  TOOL_CLASSES,
  lakeLocationSlug,
  shopItemBySku,
  permitSku,
} from '@deeppull/game-data';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { WILDLIFE_SPECIES } from '../knowledge/wildlife.ts';
import generated from './icons.generated.json' with { type: 'json' };
import {
  ICON_IDS,
  catalogThumbnail,
  cosmeticThumbnail,
  lakeThumbnail,
  magnetThumbnail,
  shopItemThumbnail,
  speciesThumbnail,
  thumbnailOf,
  vehicleThumbnail,
} from './icons.ts';

/** The folder the site serves `/assets/...` from. */
const PUBLIC = path.resolve(import.meta.dirname, '..', '..', 'public');

const CATALOG = [...DIRECT_ITEMS, ...CONTAINERS, ...HAZARDS, ...CONTAINER_CONTENTS];

describe('UI thumbnails', () => {
  it('has a picture for every catch item, container, hazard, and content', () => {
    for (const entry of CATALOG) {
      expect(catalogThumbnail(entry.code), entry.name).toBeDefined();
    }
  });

  it('has a picture for every vehicle, magnet level, and lake', () => {
    for (const vehicleClass of TOOL_CLASSES) {
      expect(vehicleThumbnail(vehicleClass), `vehicle ${vehicleClass}`).toBeDefined();
      for (const level of [1, 2, 3]) {
        expect(
          magnetThumbnail(vehicleClass, level),
          `magnet ${vehicleClass}.${level}`,
        ).toBeDefined();
      }
    }
    for (const lake of LAKES) {
      const picture = lakeThumbnail(lake.id);
      expect(picture, lake.name).toBeDefined();
      expect(picture?.shape).toBe('wide');
      expect(picture?.src).toContain(`/assets/icons/lakes/lake-${lakeLocationSlug(lake.id)}-`);
    }
  });

  it('has a picture for everything the counters sell except the sticker designs', () => {
    for (const item of SHOP_ITEMS) {
      const sticker = COSMETICS.find(
        (cosmetic) => item.family === SKU_FAMILY.cosmetic && cosmetic.id === item.index,
      )?.category;
      if (sticker === 'sticker') {
        expect(shopItemThumbnail(item), item.label).toBeUndefined();
      } else {
        expect(shopItemThumbnail(item), item.label).toBeDefined();
      }
    }
  });

  it('shows a permit as its lake', () => {
    expect(shopItemThumbnail(shopItemBySku(permitSku(3)))).toEqual(lakeThumbnail(3));
  });

  it('shows cosmetics by their own model, finish, or skin', () => {
    for (const cosmetic of COSMETICS) {
      const picture = cosmeticThumbnail(cosmetic);
      if (cosmetic.category === 'sticker') expect(picture, cosmetic.name).toBeUndefined();
      else expect(picture, cosmetic.name).toBeDefined();
    }
    const metallic = COSMETICS.filter((cosmetic) => cosmetic.name.startsWith('Metallic paint'));
    expect(new Set(metallic.map((cosmetic) => cosmeticThumbnail(cosmetic)?.src)).size).toBe(1);
  });

  it('has a picture for every species with a model', () => {
    for (const species of WILDLIFE_SPECIES) {
      if (species === 'fireflies') expect(speciesThumbnail(species)).toBeUndefined();
      else expect(speciesThumbnail(species), species).toBeDefined();
    }
  });

  it('lists every file with a srcset from 1x to 2x', () => {
    const picture = thumbnailOf('starter-car');
    expect(picture?.src).toMatch(/\/assets\/icons\/vehicles\/starter-car-128\.webp$/);
    expect(picture?.srcSet).toMatch(/starter-car-128\.webp 128w, .*starter-car-256\.webp 256w$/);
    expect(thumbnailOf('no-such-thing')).toBeUndefined();
    expect(ICON_IDS.length).toBe(generated.icons.length);
  });

  it('points at pictures the pipeline wrote', () => {
    // The public folder holds the pipeline output; a checkout without it has nothing to check.
    if (!existsSync(path.join(PUBLIC, 'assets', 'icons'))) return;
    for (const icon of generated.icons) {
      for (const width of icon.widths) {
        const file = path.join(PUBLIC, 'assets', 'icons', icon.group, `${icon.id}-${width}.webp`);
        expect(existsSync(file), file).toBe(true);
      }
    }
  });
});
