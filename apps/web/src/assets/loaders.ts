import { use } from 'react';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

import { assetUrl, modelSlotOf, type ModelSlotId } from './manifest.ts';

/**
 * Loads the models of the manifest. Only the lazily loaded world imports this module, so the
 * loaders stay out of the landing bundle (ADR 0003). Files are Meshopt compressed by the asset
 * pipeline (CLAUDE.md 10), and each file is requested once per visit.
 */

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

/** One promise per URL. A failed load resolves to undefined: the scene keeps its placeholder. */
const loads = new Map<string, Promise<GLTF | undefined>>();

/** Loads a model file once. */
export function loadModel(url: string): Promise<GLTF | undefined> {
  let pending = loads.get(url);
  if (pending === undefined) {
    pending = loader.loadAsync(url).catch((error: unknown) => {
      if (import.meta.env.DEV) console.warn(`The model ${url} could not be loaded.`, error);
      return undefined;
    });
    loads.set(url, pending);
  }
  return pending;
}

/**
 * The model of a slot, or undefined while the slot has no file: the caller then renders its
 * primitive placeholder. No request is made for a slot that is not available. While an
 * available file loads, the component suspends.
 *
 * The returned GLTF is shared: clone `gltf.scene` (with `SkeletonUtils.clone` for rigged
 * models) before mounting it more than once, or take its geometry for instancing.
 */
export function useSlotModel(id: ModelSlotId): GLTF | undefined {
  const slot = modelSlotOf(id);
  // `use` may be called conditionally: an unavailable slot never loads anything.
  return slot.available ? use(loadModel(assetUrl(slot.path))) : undefined;
}
