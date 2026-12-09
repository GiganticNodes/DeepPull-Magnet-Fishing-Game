import { existsSync } from 'node:fs';

import * as gameData from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { readGenerationManifest, slugify, titleCode, type SourceAsset } from '../src/catalog.ts';
import {
  NAMED_SLOT_ASSETS,
  NOT_YET_PRODUCED,
  NO_SLOT_ASSETS,
  buildMapping,
  resolveAsset,
} from '../src/mapping.ts';
import { DEFAULT_PATHS } from '../src/paths.ts';
import { listModelSlots, readWebManifest, type ModelSlotRef } from '../src/web-manifest.ts';

const manifest = await readWebManifest(DEFAULT_PATHS.webManifest);
const slots = listModelSlots(manifest, gameData);
const slotsById = new Map(slots.map((slot) => [slot.id, slot]));
const namedSlotIds = [...manifest.namedModels.values()].flat();

function resolve(asset: SourceAsset) {
  return resolveAsset(asset, slotsById, gameData, manifest.wearableCategories);
}

describe('the mapping tables against the game manifest', () => {
  it('decide every named slot: mapped by exactly one asset or listed as not yet produced', () => {
    const mapped = Object.values(NAMED_SLOT_ASSETS);
    expect(new Set(mapped).size).toBe(mapped.length);
    for (const slot of namedSlotIds) {
      const decisions = (mapped.includes(slot) ? 1 : 0) + (slot in NOT_YET_PRODUCED ? 1 : 0);
      expect(decisions, `slot ${slot}`).toBe(1);
    }
  });

  it('name only slots that exist and never list an asset twice', () => {
    for (const slot of Object.values(NAMED_SLOT_ASSETS)) {
      expect(namedSlotIds, `slot ${slot}`).toContain(slot);
    }
    // Not yet produced may also hold catalog slots: the ADR 0022 items wait for their art.
    for (const slot of Object.keys(NOT_YET_PRODUCED)) {
      expect(slotsById.has(slot), `slot ${slot}`).toBe(true);
    }
    for (const asset of Object.keys(NO_SLOT_ASSETS))
      expect(NAMED_SLOT_ASSETS[asset]).toBeUndefined();
  });
});

describe('resolveAsset', () => {
  const asset = (id: string, category: string, slug: string, title: string): SourceAsset => ({
    id,
    category,
    slug,
    title,
  });

  it('derives catalog slots from the code in the title, checked against the game data name', () => {
    expect(resolve(asset('B-103', 'direct-items', 'car-rim', 'Car Rim (code 7)'))).toMatchObject({
      kind: 'slot',
      rule: 'catalog',
      slot: { id: 'item-007', group: 'items' },
    });
    // The game data name may carry a qualifier the folder leaves out.
    expect(
      resolve(asset('A-065', 'direct-items', 'meteorite-fragment', 'Meteorite Fragment (code 45)')),
    ).toMatchObject({
      slot: { id: 'item-045' },
    });
    expect(
      resolve(asset('A-066', 'containers', 'tin-coin-box', 'Tin Coin Box (code 49)')),
    ).toMatchObject({
      slot: { id: 'container-049', group: 'containers' },
    });
    expect(
      resolve(asset('B-137', 'hazards', 'old-grenade', 'Old Grenade (code 58)')),
    ).toMatchObject({
      slot: { id: 'hazard-058' },
    });
    expect(
      resolve(asset('C-148', 'container-contents', 'soggy-letter', 'Soggy Letter (code 101)')),
    ).toMatchObject({
      slot: { id: 'content-101', group: 'contents' },
    });
  });

  it('refuses a code that names another item, or a title without a code', () => {
    expect(resolve(asset('X-1', 'direct-items', 'car-rim', 'Car Rim (code 8)'))).toMatchObject({
      kind: 'unmapped',
    });
    expect(resolve(asset('X-2', 'direct-items', 'car-rim', 'Car Rim'))).toMatchObject({
      kind: 'unmapped',
    });
    expect(resolve(asset('X-3', 'containers', 'car-rim', 'Car Rim (code 7)'))).toMatchObject({
      kind: 'unmapped',
    });
  });

  it('matches wearable cosmetics by name and never a material cosmetic', () => {
    expect(resolve(asset('C-182', 'cosmetics', 'hi-vis-vest', 'Hi-Vis Vest'))).toMatchObject({
      kind: 'slot',
      rule: 'wearable',
      slot: { id: 'cosmetic-005', group: 'cosmetics' },
    });
    expect(
      resolve(asset('C-188', 'cosmetics', 'magnet-skin-neon', 'Magnet skin: Neon')),
    ).toMatchObject({
      kind: 'no-slot',
    });
    expect(resolve(asset('X-4', 'cosmetics', 'neon', 'Neon'))).toMatchObject({ kind: 'unmapped' });
  });

  it('uses the named table, the no slot table, and reports anything else as unmapped', () => {
    expect(
      resolve(
        asset('A-001', 'terrain-and-environment', 'village-pond-jetty', 'Village Pond jetty'),
      ),
    ).toMatchObject({
      kind: 'slot',
      rule: 'named',
      slot: { id: 'jetty-village-pond', group: 'landmarks' },
    });
    expect(
      resolve(asset('A-011', 'vegetation-and-props', 'reed-and-cattail-clump', 'Reed')),
    ).toMatchObject({
      kind: 'no-slot',
    });
    expect(resolve(asset('C-999', 'vegetation-and-props', 'statue', 'Statue'))).toMatchObject({
      kind: 'unmapped',
      reason: 'No mapping entry: add it to NAMED_SLOT_ASSETS or NO_SLOT_ASSETS.',
    });
  });
});

describe('buildMapping', () => {
  it('reports two assets for one slot and lists the slots without a source', () => {
    const twice: SourceAsset[] = [
      { id: 'B-103', category: 'direct-items', slug: 'car-rim', title: 'Car Rim (code 7)' },
      { id: 'X-9', category: 'direct-items', slug: 'car-rim', title: 'Car Rim (code 7)' },
    ];
    const fewSlots: ModelSlotRef[] = slots.filter((slot) =>
      ['item-007', 'tree-palm', 'bench'].includes(slot.id),
    );
    const mapping = buildMapping(twice, fewSlots, gameData, manifest.wearableCategories);
    expect(mapping.sourceOfSlot.get('item-007')).toBe('B-103');
    expect(mapping.errors.some((error) => error.includes('map to the slot item-007'))).toBe(true);
    expect(mapping.unfilledSlots.map((entry) => entry.slot.id).sort()).toEqual([
      'bench',
      'tree-palm',
    ]);
    // tree-palm has an asset (C-205), but none of the assets given here fills it.
    expect(mapping.unfilledSlots.find((entry) => entry.slot.id === 'tree-palm')?.reason).toBe(
      'No asset maps to this slot: add one or list it in NOT_YET_PRODUCED.',
    );
  });
});

describe('catalog helpers', () => {
  it('reads the code of a title and slugs display names like the folders', () => {
    expect(titleCode('Bottle Caps (code 1)')).toBe(1);
    expect(titleCode('Duck')).toBeUndefined();
    expect(slugify('Golden Chest (iron frame, gold trim)')).toBe(
      'golden-chest-iron-frame-gold-trim',
    );
    expect(slugify('Hi-Vis Vest')).toBe('hi-vis-vest');
  });
});

describe.skipIf(!existsSync(DEFAULT_PATHS.generationManifest))(
  'the generation manifest of the repository',
  () => {
    it('maps every asset to a slot or to an explicit no slot reason, one asset per slot', async () => {
      const assets = await readGenerationManifest(DEFAULT_PATHS.generationManifest);
      const mapping = buildMapping(assets, slots, gameData, manifest.wearableCategories);
      expect(mapping.errors).toEqual([]);
      const unmapped = [...mapping.resolutions].filter(
        ([, resolution]) => resolution.kind === 'unmapped',
      );
      expect(unmapped).toEqual([]);
      expect(mapping.unfilledSlots.map((entry) => entry.slot.id).sort()).toEqual(
        Object.keys(NOT_YET_PRODUCED).sort(),
      );
      for (const id of [...Object.keys(NAMED_SLOT_ASSETS), ...Object.keys(NO_SLOT_ASSETS)]) {
        expect(
          assets.some((asset) => asset.id === id),
          `asset ${id}`,
        ).toBe(true);
      }
    });
  },
);
