import {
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
import { existsSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { WILDLIFE_SPECIES } from '../knowledge/wildlife.ts';
import { AWAITING_ART_CODES } from './awaiting-art.ts';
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
      // Items whose art is still to be made (ADR 0022) have none yet: the list shrinks as the
      // pipeline draws them, and a drawn item must leave the list.
      const awaiting = AWAITING_ART_CODES.has(entry.code);
      expect(catalogThumbnail(entry.code) === undefined, entry.name).toBe(awaiting);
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

  it('has a picture for everything the counters sell', () => {
    for (const item of SHOP_ITEMS) {
      expect(shopItemThumbnail(item), item.label).toBeDefined();
    }
  });

  it('shows cosmetics by their own model, finish, skin, or sticker design', () => {
    for (const cosmetic of COSMETICS) {
      expect(cosmeticThumbnail(cosmetic), cosmetic.name).toBeDefined();
    }
    const stickers = COSMETICS.filter((cosmetic) => cosmetic.category === 'sticker');
    expect(new Set(stickers.map((cosmetic) => cosmeticThumbnail(cosmetic)?.src)).size).toBe(8);
    const metallic = COSMETICS.filter((cosmetic) => cosmetic.name.startsWith('Metallic paint'));
    // One picture per vehicle: the finish on the vehicle it is sold for.
    expect(new Set(metallic.map((cosmetic) => cosmeticThumbnail(cosmetic)?.src)).size).toBe(4);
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
