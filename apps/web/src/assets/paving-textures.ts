import type { AppBase } from 'playcanvas';

import {
  loadTextureSets,
  parseTextureSets,
  type LoadedTextureSet,
  type TextureSetInfo,
} from './ground-textures.ts';
import generated from './paving-textures.generated.json' with { type: 'json' };

/**
 * The tiling texture sets of the paved ground (bug 112): Town's square, the paths, the lots'
 * forecourts and driveways. Encoded by the asset pipeline (`pnpm --filter @deeppull/asset-pipeline
 * ground`) from CC0 ambientCG scans into `public/assets/ground/paving-*.ktx2` and listed in
 * `paving-textures.generated.json`, as the terrain's layers are (`ground-textures.ts`): an sRGB
 * albedo with the roughness in alpha and a linear normal map, both tiling with mipmaps. Loaded
 * once per application; the loading screen counts them.
 */

export type PavingSet = 'stone' | 'gravel' | 'concrete' | 'asphalt';

export const PAVING_SETS: readonly PavingSet[] = ['stone', 'gravel', 'concrete', 'asphalt'];

/** The sets the pipeline wrote. */
export const PAVING_TEXTURES: ReadonlyMap<PavingSet, TextureSetInfo<PavingSet>> = parseTextureSets(
  generated,
  PAVING_SETS,
);

const loads = new WeakMap<AppBase, Promise<ReadonlyMap<PavingSet, LoadedTextureSet<PavingSet>>>>();

/** Loads every paving set once per application: the sets that loaded, by name. */
export function loadPavingTextures(
  app: AppBase,
): Promise<ReadonlyMap<PavingSet, LoadedTextureSet<PavingSet>>> {
  let pending = loads.get(app);
  if (pending === undefined) {
    pending = loadTextureSets(app, PAVING_TEXTURES);
    loads.set(app, pending);
  }
  return pending;
}
