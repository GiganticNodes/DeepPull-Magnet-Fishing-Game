import { basisInitialize, meshoptInitialize } from 'playcanvas';
// The meshoptimizer decoder, the one three's GLTFLoader used. It is plain JavaScript with the
// decoder's WebAssembly inlined. When three leaves the workspace, import the same object from
// the `meshoptimizer` package instead (ADR 0010, risks).
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

import { basisTranscoderUrls, transcoderWorkers } from './decoder-urls.ts';

/**
 * Sets up the two decoders the model files of the asset pipeline need (ADR 0008): Meshopt for
 * the compressed geometry (`EXT_meshopt_compression`) and the Basis Universal transcoder for the
 * KTX2 textures (`KHR_texture_basisu`). Both are global to the page, so every engine host shares
 * them; the transcoder starts with the first texture that needs it. PlayCanvas picks the GPU
 * format of each transcoded texture from the device that loads it, so nothing here waits for a
 * renderer, unlike three's `KTX2Loader.detectSupport`.
 */

let initialized = false;

/** Configures the decoders once per page. Safe to call from every host. */
export function initAssetDecoders(): void {
  if (initialized) return;
  initialized = true;
  meshoptInitialize({ decoder: MeshoptDecoder });
  const cores = typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency;
  basisInitialize({
    ...basisTranscoderUrls(import.meta.env.BASE_URL),
    lazyInit: true,
    numWorkers: transcoderWorkers(cores),
  });
}
