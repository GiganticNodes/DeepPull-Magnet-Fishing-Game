import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { LOCATION_SLUGS, validateLocationLayout } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { readGenerationManifest } from '../src/catalog.ts';
import { DEFAULT_PATHS, LOCATION_SOURCE_CATEGORY } from '../src/paths.ts';

/**
 * The layout contract itself is tested in `@deeppull/game-data`, which the game shares; here
 * every layout of the Blender lanes in the repository is checked against it, with the
 * generation manifest the pipeline reads.
 */

const locationsRoot = path.join(DEFAULT_PATHS.source, LOCATION_SOURCE_CATEGORY);
const builtLocations = LOCATION_SLUGS.filter((slug) =>
  existsSync(path.join(locationsRoot, slug, 'layout.json')),
);

describe.skipIf(builtLocations.length === 0 || !existsSync(DEFAULT_PATHS.generationManifest))(
  'the location layouts of the repository',
  () => {
    it.each(builtLocations)('%s follows the contract', async (slug) => {
      const assets = await readGenerationManifest(DEFAULT_PATHS.generationManifest);
      const raw = JSON.parse(
        readFileSync(path.join(locationsRoot, slug, 'layout.json'), 'utf8'),
      ) as unknown;
      const { issues } = validateLocationLayout(raw, slug, {
        assetSlugOf: (id) => assets.find((asset) => asset.id === id)?.slug,
      });
      expect(issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    });
  },
);
