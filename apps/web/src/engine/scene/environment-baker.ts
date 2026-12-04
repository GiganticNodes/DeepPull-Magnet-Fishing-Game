import {
  EnvLighting,
  FloatPacking,
  PIXELFORMAT_RGBA16F,
  TEXTURELOCK_WRITE,
  Texture,
  type GraphicsDevice,
} from 'playcanvas';

import { atlasSize } from './environment.ts';
import {
  EnvironmentRadiance,
  cubeTexelDirection,
  type EnvironmentSpec,
} from './environment-radiance.ts';

/**
 * An environment that changes over time (the living world's day and night, ADR 0003 and ADR
 * 0010): the same CPU filled cube map and PlayCanvas prefilter as `createEnvironmentAtlas`, but
 * the textures are made once and filled again in place. The scene keeps one atlas, so a new
 * environment changes no shader (a new `scene.envAtlas` would rebuild the variant of every lit
 * material), and the CPU fill is spread over frames (`step`) so a bake never stalls a frame.
 */

/**
 * The lighting source (the cube PlayCanvas prefilters the atlas from, with 1024 samples per
 * texel) is at most this wide: a rebake costs 6 * 64 * 64 * 1024 texture reads on the GPU.
 */
export const LIGHTING_SOURCE_MAX = 64;

/** Texels of the cube map filled per `step` by default: a few milliseconds of CPU. */
export const DEFAULT_TEXEL_BUDGET = 8_192;

/** Where a fill of `total` texels stands after one more slice of at most `budget` texels. */
export function nextFillCursor(cursor: number, total: number, budget: number): number {
  return Math.min(total, cursor + Math.max(1, Math.floor(budget)));
}

/** Writes the radiance of texels `from` up to `to` (counted over all six faces) into `faces`. */
function fillTexels(
  radiance: EnvironmentRadiance,
  faces: readonly Uint16Array[],
  size: number,
  from: number,
  to: number,
  texel: Float32Array,
): void {
  const perFace = size * size;
  for (let index = from; index < to; index += 1) {
    const face = Math.floor(index / perFace);
    const inFace = index - face * perFace;
    const row = Math.floor(inFace / size);
    const column = inFace - row * size;
    const v = ((row + 0.5) / size) * 2 - 1;
    const u = ((column + 0.5) / size) * 2 - 1;
    const [x, y, z] = cubeTexelDirection(face, u, v);
    radiance.sample(x, y, z, texel);
    const pixels = faces[face];
    if (pixels === undefined) continue;
    const offset = inFace * 4;
    pixels[offset] = FloatPacking.float2Half(texel[0] ?? 0);
    pixels[offset + 1] = FloatPacking.float2Half(texel[1] ?? 0);
    pixels[offset + 2] = FloatPacking.float2Half(texel[2] ?? 0);
    pixels[offset + 3] = FloatPacking.float2Half(1);
  }
}

/**
 * The GPU prefilter of PlayCanvas (`EnvLighting`): replaced in tests, where the null device
 * cannot draw.
 */
export interface Prefilter {
  readonly generateLightingSource: (
    source: Texture,
    options: { readonly target?: Texture; readonly size?: number },
  ) => Texture;
  readonly generateAtlas: (
    source: Texture,
    options: { readonly target?: Texture; readonly size?: number },
  ) => Texture;
}

/** One changing environment: put `atlas` on the scene once, then bake into it. */
export class EnvironmentBaker {
  /** The prefiltered environment for `scene.envAtlas`. Its contents change, never the texture. */
  readonly atlas: Texture;
  /** Side of each cube face, in texels. */
  readonly size: number;
  private readonly cube: Texture;
  private readonly lighting: Texture;
  private readonly prefilter: Prefilter;
  private readonly texel = new Float32Array(3);
  private radiance: EnvironmentRadiance | undefined = undefined;
  /**
   * The pixels of the six faces of `cube`, filled while a bake is under way and handed to the
   * texture face by face once it is complete (a cube texture takes one lock at a time).
   */
  private readonly faces: Uint16Array[];
  private cursor = 0;

  /**
   * Makes the textures and bakes `spec` at once, so the first frame is already lit.
   *
   * @param resolution Side of each cube face in texels (the quality preset's).
   */
  constructor(
    device: GraphicsDevice,
    resolution: number,
    spec: EnvironmentSpec,
    prefilter: Prefilter = EnvLighting,
  ) {
    this.prefilter = prefilter;
    this.size = Math.max(4, Math.round(resolution));
    const faces: Uint16Array[] = [];
    for (let face = 0; face < 6; face += 1) faces.push(new Uint16Array(this.size * this.size * 4));
    this.faces = faces;
    fillTexels(
      new EnvironmentRadiance(spec),
      faces,
      this.size,
      0,
      6 * this.size * this.size,
      this.texel,
    );
    this.cube = new Texture(device, {
      name: 'environment-source',
      cubemap: true,
      width: this.size,
      height: this.size,
      format: PIXELFORMAT_RGBA16F,
      mipmaps: false,
      // A copy: the texture's own pixels change only when a complete bake is handed over.
      levels: [faces.map((pixels) => pixels.slice())],
    });
    this.lighting = prefilter.generateLightingSource(this.cube, {
      size: Math.min(LIGHTING_SOURCE_MAX, Math.max(this.size, 32)),
    });
    this.atlas = prefilter.generateAtlas(this.lighting, { size: atlasSize(this.size) });
  }

  /** True while a bake is under way. */
  get busy(): boolean {
    return this.radiance !== undefined;
  }

  /** Begins a bake of `spec`, dropping any bake under way. `step` carries it out. */
  start(spec: EnvironmentSpec): void {
    this.radiance = new EnvironmentRadiance(spec);
    this.cursor = 0;
  }

  /**
   * Fills up to `texelBudget` more texels of the bake under way; once all are filled, uploads
   * the cube and prefilters it into the atlas on the GPU. Returns true when that happened.
   */
  step(texelBudget: number = DEFAULT_TEXEL_BUDGET): boolean {
    const radiance = this.radiance;
    if (radiance === undefined) return false;
    const total = 6 * this.size * this.size;
    const next = nextFillCursor(this.cursor, total, texelBudget);
    fillTexels(radiance, this.faces, this.size, this.cursor, next, this.texel);
    this.cursor = next;
    if (next < total) return false;
    for (let face = 0; face < 6; face += 1) {
      const pixels = this.faces[face];
      const target = this.cube.lock({ face, mode: TEXTURELOCK_WRITE }) as Uint16Array;
      if (pixels !== undefined) target.set(pixels);
      // Uploads the face marked by the lock.
      this.cube.unlock();
    }
    this.prefilter.generateLightingSource(this.cube, { target: this.lighting });
    this.prefilter.generateAtlas(this.lighting, { target: this.atlas });
    this.radiance = undefined;
    return true;
  }

  /** Carries the bake under way out at once. */
  finish(): void {
    while (this.busy) this.step(Number.MAX_SAFE_INTEGER);
  }

  /** Destroys the textures. Take the atlas off the scene first (`releaseEnvironment`). */
  destroy(): void {
    this.radiance = undefined;
    this.cube.destroy();
    this.lighting.destroy();
    this.atlas.destroy();
  }
}
