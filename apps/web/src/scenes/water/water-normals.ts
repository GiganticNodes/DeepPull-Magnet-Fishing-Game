import {
  ADDRESS_REPEAT,
  FILTER_LINEAR,
  FILTER_LINEAR_MIPMAP_LINEAR,
  PIXELFORMAT_RGBA8,
  Texture,
  type GraphicsDevice,
} from 'playcanvas';

/**
 * The wave texture of the water: a tileable field of small waves, made in code instead of
 * downloaded (no file to ship, no license to track, and tileable by construction). It sums
 * waves whose wave vectors are whole numbers of cycles per tile, so the field repeats exactly;
 * their heights fall with frequency like a wind sea's spectrum (`WAVE_SPECTRUM_SLOPE`), their
 * directions and phases come from a seeded generator, so every run makes the same texture.
 *
 * RGB holds the surface normal (x along the tile's u, y along v, z up), A the height, which the
 * shader reads as the pattern of the foam. Pure but for `waterNormalTexture`.
 */

/** Side of the texture in texels. */
export const WAVE_TEXTURE_SIZE = 256;
/** Waves summed into the field. */
export const WAVE_COUNT = 72;
/** Lowest and highest frequency, in cycles per tile. */
const MIN_CYCLES = 2;
const MAX_CYCLES = 28;
/** Amplitude falls as frequency to this power: a wind sea's spectrum, roughly. */
export const WAVE_SPECTRUM_SLOPE = 1.45;
/** Normals are made from slopes scaled by this, so the steepest texel leans about 50 degrees. */
const SLOPE_SCALE = 1;

/** A small seeded generator (mulberry32): the same seed always makes the same waves. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** One wave of the field: whole cycles per tile along u and v, its height, and its phase. */
export interface Wave {
  readonly cu: number;
  readonly cv: number;
  readonly amplitude: number;
  readonly phase: number;
}

/** The waves of the field for `seed`. Every wave vector is a whole number of cycles per tile. */
export function waveSet(seed: number, count: number = WAVE_COUNT): Wave[] {
  const next = random(seed);
  const waves: Wave[] = [];
  const used = new Set<string>();
  let guard = 0;
  while (waves.length < count && guard < count * 40) {
    guard += 1;
    // Frequencies spread evenly in log scale, so every octave holds about as many waves.
    const cycles = MIN_CYCLES * (MAX_CYCLES / MIN_CYCLES) ** next();
    const angle = next() * Math.PI * 2;
    const cu = Math.round(Math.cos(angle) * cycles);
    const cv = Math.round(Math.sin(angle) * cycles);
    if (cu === 0 && cv === 0) continue;
    const key = `${cu}:${cv}`;
    if (used.has(key)) continue;
    used.add(key);
    const k = Math.hypot(cu, cv);
    waves.push({
      cu,
      cv,
      amplitude: (0.6 + 0.8 * next()) / k ** WAVE_SPECTRUM_SLOPE,
      phase: next() * Math.PI * 2,
    });
  }
  return waves;
}

/**
 * The texels of the wave texture, RGBA8, `size` by `size`: the normal in RGB (0.5 is level), the
 * height in A (0 lowest, 255 highest).
 */
export function waveTexels(size: number = WAVE_TEXTURE_SIZE, seed = 35): Uint8Array {
  const waves = waveSet(seed);
  const heights = new Float32Array(size * size);
  const du = new Float32Array(size * size);
  const dv = new Float32Array(size * size);
  const tau = Math.PI * 2;
  for (const wave of waves) {
    // Per row and column sines by the angle addition rule: one sin and cos per texel.
    const stepU = (tau * wave.cu) / size;
    const stepV = (tau * wave.cv) / size;
    const slopeU = wave.amplitude * tau * wave.cu;
    const slopeV = wave.amplitude * tau * wave.cv;
    for (let row = 0; row < size; row += 1) {
      const rowPhase = wave.phase + stepV * row;
      for (let column = 0; column < size; column += 1) {
        const angle = rowPhase + stepU * column;
        const s = Math.sin(angle);
        const c = Math.cos(angle);
        const at = row * size + column;
        heights[at] = (heights[at] ?? 0) + wave.amplitude * s;
        du[at] = (du[at] ?? 0) + slopeU * c;
        dv[at] = (dv[at] ?? 0) + slopeV * c;
      }
    }
  }
  let low = Infinity;
  let high = -Infinity;
  let steepest = 1e-6;
  for (let at = 0; at < heights.length; at += 1) {
    const h = heights[at] ?? 0;
    low = Math.min(low, h);
    high = Math.max(high, h);
    steepest = Math.max(steepest, Math.hypot(du[at] ?? 0, dv[at] ?? 0));
  }
  const texels = new Uint8Array(size * size * 4);
  const scale = SLOPE_SCALE / steepest;
  for (let at = 0; at < heights.length; at += 1) {
    const x = -(du[at] ?? 0) * scale;
    const y = -(dv[at] ?? 0) * scale;
    const length = Math.hypot(x, y, 1);
    texels[at * 4] = Math.round(((x / length) * 0.5 + 0.5) * 255);
    texels[at * 4 + 1] = Math.round(((y / length) * 0.5 + 0.5) * 255);
    texels[at * 4 + 2] = Math.round(((1 / length) * 0.5 + 0.5) * 255);
    texels[at * 4 + 3] = Math.round(
      (((heights[at] ?? 0) - low) / Math.max(1e-6, high - low)) * 255,
    );
  }
  return texels;
}

/** The texels, made once per page (about 50 ms) and shared by every device. */
let texels: Uint8Array | undefined;

const TEXTURES = new WeakMap<GraphicsDevice, Texture>();

/** The wave texture on `device`: repeating, mipmapped, filtered at a slant. Never destroy it. */
export function waterNormalTexture(device: GraphicsDevice): Texture {
  let texture = TEXTURES.get(device);
  if (texture === undefined) {
    texels ??= waveTexels();
    texture = new Texture(device, {
      name: 'water-waves',
      width: WAVE_TEXTURE_SIZE,
      height: WAVE_TEXTURE_SIZE,
      format: PIXELFORMAT_RGBA8,
      mipmaps: true,
      minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
      magFilter: FILTER_LINEAR,
      addressU: ADDRESS_REPEAT,
      addressV: ADDRESS_REPEAT,
      anisotropy: 8,
      levels: [texels],
    });
    TEXTURES.set(device, texture);
  }
  return texture;
}
