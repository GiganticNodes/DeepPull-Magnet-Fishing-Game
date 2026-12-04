/**
 * Where the decoders of the model files are served (ADR 0008, ADR 0010). Pure, so the paths are
 * tested; `decoders.ts` hands them to the engine.
 */

/**
 * The folder of the Basis Universal transcoder below the site root. The Vite config
 * (`basisTranscoder` in `vite.config.ts`) serves it there in development and writes it there in
 * the build.
 */
export const BASIS_FOLDER = 'basis/';

export const BASIS_GLUE_FILE = 'basis_transcoder.js';
export const BASIS_WASM_FILE = 'basis_transcoder.wasm';

/** The URLs of the transcoder's script and WebAssembly module below the base the site uses. */
export function basisTranscoderUrls(base: string): {
  readonly glueUrl: string;
  readonly wasmUrl: string;
} {
  const root = base.endsWith('/') ? base : `${base}/`;
  return {
    glueUrl: `${root}${BASIS_FOLDER}${BASIS_GLUE_FILE}`,
    wasmUrl: `${root}${BASIS_FOLDER}${BASIS_WASM_FILE}`,
  };
}

/**
 * How many workers transcode KTX2 textures: half the cores, at least one and at most four, as
 * three's `KTX2Loader` allowed before the migration.
 */
export function transcoderWorkers(cores: number | undefined): number {
  if (cores === undefined || !Number.isFinite(cores)) return 1;
  return Math.min(4, Math.max(1, Math.floor(cores / 2)));
}
