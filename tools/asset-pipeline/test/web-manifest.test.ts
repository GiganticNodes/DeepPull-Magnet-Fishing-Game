import * as gameData from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { DEFAULT_PATHS } from '../src/paths.ts';
import { listModelSlots, parseWebManifest, readWebManifest } from '../src/web-manifest.ts';

describe('the web manifest read as data', () => {
  it('yields the named groups, the catalog groups, and the wearable categories', async () => {
    const manifest = await readWebManifest(DEFAULT_PATHS.webManifest);
    expect([...manifest.namedModels.keys()]).toEqual(
      expect.arrayContaining([
        'terrain',
        'props',
        'town',
        'museum',
        'landmarks',
        'vehicles',
        'magnets',
        'player',
      ]),
    );
    expect(manifest.namedModels.get('player')).toEqual(['player']);
    expect(Object.fromEntries(manifest.catalogGroups)).toEqual({
      cosmetic: 'cosmetics',
      item: 'items',
      container: 'containers',
      hazard: 'hazards',
      content: 'contents',
    });
    expect(manifest.wearableCategories).toEqual(['hat', 'vest', 'boots']);
    // The trees and buildings the world draws far away as baked impostors, each a named slot.
    expect(manifest.impostorModels).toEqual([
      'tree-broadleaf',
      'tree-conifer',
      'tree-palm',
      'house-1',
      'house-2',
      'house-3',
      'house-4',
      'workshop-garage',
      'fuel-station',
      'scrap-shop',
      'museum',
      'lighthouse',
      'quarry-structures',
    ]);
  });

  it('lists every slot once, with the path rule of the manifest', async () => {
    const manifest = await readWebManifest(DEFAULT_PATHS.webManifest);
    const slots = listModelSlots(manifest, gameData);
    const named = [...manifest.namedModels.values()].reduce((sum, ids) => sum + ids.length, 0);
    expect(slots).toHaveLength(
      named +
        6 +
        gameData.DIRECT_ITEMS.length +
        gameData.CONTAINERS.length +
        gameData.HAZARDS.length +
        gameData.CONTAINER_CONTENTS.length,
    );
    expect(new Set(slots.map((slot) => slot.id)).size).toBe(slots.length);
    for (const slot of slots) {
      expect(slot.url).toBe(`/assets/models/${slot.group}/${slot.id}.glb`);
      expect(slot.url).toMatch(/^\/assets\/models\/[a-z]+\/[a-z0-9-]+\.glb$/);
    }
    expect(slots.find((slot) => slot.id === 'item-007')?.group).toBe('items');
    expect(slots.find((slot) => slot.id === 'cosmetic-006')?.group).toBe('cosmetics');
  });

  it('fails loudly when the manifest no longer has the expected shape', () => {
    expect(() => parseWebManifest('const OTHER = {};')).toThrow(/NAMED_MODELS/);
    expect(() =>
      parseWebManifest(
        "const NAMED_MODELS = { props: ['bench'] } as const; const WEARABLE_CATEGORIES = new Set(['hat']);",
      ),
    ).toThrow(/modelSlot call/);
  });
});
