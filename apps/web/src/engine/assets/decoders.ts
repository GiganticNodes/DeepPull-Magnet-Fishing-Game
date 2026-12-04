// The decoder of `meshoptimizer` 1.1.1, the library the asset pipeline encodes with (ADR 0008):
// plain JavaScript with its WebAssembly inlined, the same decoder three's GLTFLoader used.
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { basisInitialize, meshoptInitialize } from 'playcanvas';

import { basisTranscoderUrls, transcoderWorkers } from './decoder-urls.ts';

/**
 * Sets up the two decoders the model files of the asset pipeline need (ADR 0008): Meshopt for
 * the compressed geometry (`EXT_meshopt_compression`) and the Basis Universal transcoder for the
 * KTX2 textures (`KHR_texture_basisu`). Both are global to the page, so every engine host shares
 * them; the transcoder starts with the first texture that needs it. The transcoder is Binomial's
 * Basis Universal build, vendored in `apps/web/vendor/basis/` and served at `/basis/` by the Vite
 * config (ADR 0010). PlayCanvas picks the GPU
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
