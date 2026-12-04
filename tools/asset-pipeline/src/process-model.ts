import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

import { dedupProperties } from './optimize/dedup.ts';
import { splitGlass } from './optimize/glass.ts';
import { pruneUnused } from './optimize/prune.ts';
import { quantizeAll } from './optimize/quantize.ts';
import { reorderAll } from './optimize/reorder.ts';
import { geometryStats, type GeometryStats } from './optimize/stats.ts';
import { captureReference, verifyWritten } from './optimize/verify.ts';
import { weldAll } from './optimize/weld.ts';
import {
  encodeTexturesKtx2,
  listTextureRecords,
  type CommandRunner,
  type TextureRecord,
  type Toktx,
} from './textures.ts';

/**
 * Bump when the processing changes the bytes it writes: every cached output is then rebuilt.
 */
export const PIPELINE_VERSION = 1;

/** How the textures of a file are written. */
export type TextureStrategy =
  | { readonly mode: 'png' }
  | { readonly mode: 'ktx2'; readonly toktx: Toktx; readonly runner: CommandRunner };

/** The texture mode recorded per file: KTX2, PNG kept as baked, or a file without textures. */
export type FileTextureMode = 'ktx2' | 'png' | 'none';

/** A glTF Transform reader and writer with every extension and the Meshopt codec registered. */
export async function createIO(): Promise<NodeIO> {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder,
  });
}

export interface OptimizedModel {
  readonly bytes: Uint8Array;
  readonly stats: GeometryStats;
  readonly textureMode: FileTextureMode;
  readonly textures: readonly TextureRecord[];
  /** Meshes whose positions stay float, with the reason. */
  readonly floatPositions: readonly string[];
  /** Largest bounds difference of a mesh after quantization, in meters. */
  readonly maxPositionError: number;
}

/**
 * Optimizes one GLB: prune, dedup, glass split (solid triangles of blended materials drawn
 * opaque), weld, reorder, quantize (KHR_mesh_quantization), textures, and Meshopt compression (EXT_meshopt_compression) on write. Node names, levels of detail,
 * skins, animations, and their extras survive. The written bytes are read back and verified;
 * any difference throws, so a broken file is never written.
 */
export async function optimizeModel(
  io: NodeIO,
  source: Uint8Array,
  textures: TextureStrategy,
): Promise<OptimizedModel> {
  const document = await io.readBinary(source);
  pruneUnused(document);
  dedupProperties(document);
  splitGlass(document);
  weldAll(document);
  reorderAll(document, MeshoptEncoder);

  const reference = captureReference(document, geometryStats(document));
  const quantized = quantizeAll(document);
  pruneUnused(document);

  if (textures.mode === 'ktx2') await encodeTexturesKtx2(document, textures.toktx, textures.runner);
  const textureRecords = listTextureRecords(document);

  // FILTER: positions and UVs are written as quantized above; normals and tangents take the
  // octahedral filter, animation rotations the quaternion filter, and translations and scales
  // the exponential filter. Measured 7 to 17 % smaller than QUANTIZE on the current exports.
  document
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  const bytes = await io.writeBinary(document);

  const written = await io.readBinary(bytes);
  const stats = geometryStats(written);
  const verification = verifyWritten(reference, written, stats, quantized);
  if (verification.problems.length > 0) {
    throw new Error(
      `Verification of the written file failed: ${verification.problems.join('; ')}.`,
    );
  }

  return {
    bytes,
    stats,
    textureMode:
      textureRecords.length === 0
        ? 'none'
        : textureRecords.every((texture) => texture.mimeType === 'image/ktx2')
          ? 'ktx2'
          : 'png',
    textures: textureRecords,
    floatPositions: quantized.floatPositions,
    maxPositionError: verification.maxPositionError,
  };
}
