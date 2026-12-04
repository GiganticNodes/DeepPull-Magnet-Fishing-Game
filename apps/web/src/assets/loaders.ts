import { use } from 'react';
import type { WebGLRenderer } from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

import { parseLocation, type LocationData } from '../systems/locations/location-data.ts';
import {
  assetUrl,
  locationPath,
  modelSlotOf,
  type LocationSlug,
  type ModelSlotId,
} from './manifest.ts';

/**
 * Loads the models of the manifest. Only the lazily loaded world imports this module, so the
 * loaders stay out of the landing bundle (ADR 0003). Files are Meshopt compressed by the asset
 * pipeline (CLAUDE.md 10) and carry KTX2 textures (Basis Universal, ADR 0008) or PNG ones,
 * and each file is requested once per visit.
 */

/**
 * Where the Basis Universal transcoder of the installed three package is served: the Vite
 * config (`basisTranscoder` in `vite.config.ts`) serves it there in development and writes it
 * there in the build.
 */
export const BASIS_TRANSCODER_PATH = '/basis/';

const ktx2 = new KTX2Loader().setTranscoderPath(BASIS_TRANSCODER_PATH);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2);

/**
 * KTX2 textures are transcoded to a format the graphics card reads, which `KTX2Loader` learns
 * from the renderer. Loads wait for it, so a model requested during the first render of the
 * canvas never meets an unconfigured loader.
 */
let rendererReady: (() => void) | undefined;
const textureSupport = new Promise<void>((resolve) => {
  rendererReady = resolve;
});

/** Tells the loaders which compressed texture formats the renderer supports. Call it once. */
export function initTextureSupport(renderer: WebGLRenderer): void {
  ktx2.detectSupport(renderer);
  rendererReady?.();
  rendererReady = undefined;
}

/** One promise per URL. A failed load resolves to undefined: the scene keeps its placeholder. */
const loads = new Map<string, Promise<GLTF | undefined>>();

/** Loads a model file once. */
export function loadModel(url: string): Promise<GLTF | undefined> {
  let pending = loads.get(url);
  if (pending === undefined) {
    pending = textureSupport
      .then(() => loader.loadAsync(url))
      .catch((error: unknown) => {
        if (import.meta.env.DEV) console.warn(`The model ${url} could not be loaded.`, error);
        return undefined;
      });
    loads.set(url, pending);
  }
  return pending;
}

const layouts = new Map<LocationSlug, Promise<LocationData>>();

/**
 * Loads and checks the layout of a location once (`/assets/locations/<slug>.json`). Rejects when
 * the file is missing or does not follow the contract, so the caller keeps the region's own
 * scenery.
 */
export function loadLocation(slug: LocationSlug): Promise<LocationData> {
  let pending = layouts.get(slug);
  if (pending === undefined) {
    pending = fetch(assetUrl(locationPath(slug))).then(async (response) => {
      if (!response.ok) throw new Error(`The layout of ${slug} answered ${response.status}.`);
      return parseLocation(await response.json(), slug);
    });
    layouts.set(slug, pending);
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
