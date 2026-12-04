import type { RgbaImage } from './png.ts';

/**
 * The atlas of an impostor and its mipmap chain, made by the bake instead of toktx so the far
 * trees keep their foliage when the graphics card samples a smaller level:
 *
 * - Colors are averaged by coverage (premultiplied), so the empty texels around a crown never
 *   darken its edge.
 * - The alpha of every view is rescaled per level so the share of texels the game's cutout
 *   keeps (alpha at least `CUTOFF`) stays the share of the full size picture: a plain average
 *   would thin a crown into a skeleton a few levels down.
 * - Texels nothing covers take the color and normal of their nearest covered neighbors
 *   (dilation), inside their own view, so bilinear filtering never pulls in black.
 *
 * A level halves both sides with a 2x2 box until the views are 1 texel; views are powers of
 * two, so no box ever straddles two views. Below that the levels go on to 1 x 1 as the graphics
 * card needs a whole chain. Pure.
 */

/** The alpha the game's cutout keeps. */
export const CUTOFF = 0.5;

/** Float planes of an atlas level: albedo (linear RGB, coverage) and normal (XYZ, occlusion). */
export interface AtlasLevel {
  readonly width: number;
  readonly height: number;
  readonly albedo: Float32Array;
  readonly normal: Float32Array;
}

/** Side of one view in this level, at least 1. */
function viewSide(frame: number, level: number): number {
  return Math.max(1, frame >> level);
}

/**
 * Fills the texels nothing covers with the average of their covered neighbors, ring by ring,
 * without crossing from one view into the next. Texels that stay empty take the view's mean.
 */
export function dilate(level: AtlasLevel, view: number, rings: number): void {
  const { width, height, albedo, normal } = level;
  const filled = new Uint8Array(width * height);
  for (let index = 0; index < width * height; index += 1) {
    filled[index] = (albedo[index * 4 + 3] ?? 0) > 0 ? 1 : 0;
  }
  const columns = Math.ceil(width / view);
  const rows = Math.ceil(height / view);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x0 = column * view;
      const y0 = row * view;
      const x1 = Math.min(width, x0 + view);
      const y1 = Math.min(height, y0 + view);
      for (let ring = 0; ring < rings; ring += 1) {
        const next: number[] = [];
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const index = y * width + x;
            if (filled[index] === 1) continue;
            let count = 0;
            const sum = [0, 0, 0, 0, 0, 0, 0];
            for (let dy = -1; dy <= 1; dy += 1) {
              for (let dx = -1; dx <= 1; dx += 1) {
                const nx = x + dx;
                const ny = y + dy;
                if (nx < x0 || nx >= x1 || ny < y0 || ny >= y1) continue;
                const neighbor = ny * width + nx;
                if (filled[neighbor] !== 1) continue;
                count += 1;
                for (let channel = 0; channel < 3; channel += 1) {
                  sum[channel] = (sum[channel] ?? 0) + (albedo[neighbor * 4 + channel] ?? 0);
                }
                for (let channel = 0; channel < 4; channel += 1) {
                  sum[3 + channel] =
                    (sum[3 + channel] ?? 0) + (normal[neighbor * 4 + channel] ?? 0);
                }
              }
            }
            if (count > 0) next.push(index, count, ...sum);
          }
        }
        if (next.length === 0) break;
        for (let at = 0; at < next.length; at += 9) {
          const index = next[at] ?? 0;
          const count = next[at + 1] ?? 1;
          for (let channel = 0; channel < 3; channel += 1) {
            albedo[index * 4 + channel] = (next[at + 2 + channel] ?? 0) / count;
          }
          for (let channel = 0; channel < 4; channel += 1) {
            normal[index * 4 + channel] = (next[at + 5 + channel] ?? 0) / count;
          }
          filled[index] = 1;
        }
      }
      // What the rings did not reach takes the mean of the view.
      let count = 0;
      const mean = [0, 0, 0, 0, 0, 0, 0];
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const index = y * width + x;
          if (filled[index] !== 1) continue;
          count += 1;
          for (let channel = 0; channel < 3; channel += 1) {
            mean[channel] = (mean[channel] ?? 0) + (albedo[index * 4 + channel] ?? 0);
          }
          for (let channel = 0; channel < 4; channel += 1) {
            mean[3 + channel] = (mean[3 + channel] ?? 0) + (normal[index * 4 + channel] ?? 0);
          }
        }
      }
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const index = y * width + x;
          if (filled[index] === 1) continue;
          for (let channel = 0; channel < 3; channel += 1) {
            albedo[index * 4 + channel] = count === 0 ? 0 : (mean[channel] ?? 0) / count;
          }
          for (let channel = 0; channel < 4; channel += 1) {
            normal[index * 4 + channel] =
              count === 0
                ? channel === 1 || channel === 3
                  ? 1
                  : 0
                : (mean[3 + channel] ?? 0) / count;
          }
        }
      }
    }
  }
  // Dilated normals are averages: make them unit again.
  for (let index = 0; index < width * height; index += 1) {
    const x = normal[index * 4] ?? 0;
    const y = normal[index * 4 + 1] ?? 0;
    const z = normal[index * 4 + 2] ?? 0;
    const length = Math.hypot(x, y, z);
    if (length > 1e-6) {
      normal[index * 4] = x / length;
      normal[index * 4 + 1] = y / length;
      normal[index * 4 + 2] = z / length;
    } else {
      normal[index * 4] = 0;
      normal[index * 4 + 1] = 1;
      normal[index * 4 + 2] = 0;
    }
  }
}

/** The share of texels of a view region whose alpha, times `scale`, the cutout keeps. */
function keptShare(
  albedo: Float32Array,
  width: number,
  x0: number,
  y0: number,
  side: number,
  scale: number,
): number {
  let kept = 0;
  for (let y = y0; y < y0 + side; y += 1) {
    for (let x = x0; x < x0 + side; x += 1) {
      if ((albedo[(y * width + x) * 4 + 3] ?? 0) * scale >= CUTOFF) kept += 1;
    }
  }
  return kept / (side * side);
}

/** The next smaller level: a 2x2 box, colors and normals weighted by coverage. */
export function downsample(level: AtlasLevel): AtlasLevel {
  const width = Math.max(1, level.width >> 1);
  const height = Math.max(1, level.height >> 1);
  const albedo = new Float32Array(width * height * 4);
  const normal = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let weight = 0;
      let alpha = 0;
      let taps = 0;
      const color = [0, 0, 0];
      const plain = [0, 0, 0, 0, 0, 0, 0];
      const direction = [0, 0, 0, 0];
      for (let dy = 0; dy < 2; dy += 1) {
        for (let dx = 0; dx < 2; dx += 1) {
          const sx = Math.min(level.width - 1, x * 2 + dx);
          const sy = Math.min(level.height - 1, y * 2 + dy);
          const source = (sy * level.width + sx) * 4;
          const a = level.albedo[source + 3] ?? 0;
          taps += 1;
          alpha += a;
          weight += a;
          for (let channel = 0; channel < 3; channel += 1) {
            color[channel] = (color[channel] ?? 0) + (level.albedo[source + channel] ?? 0) * a;
            plain[channel] = (plain[channel] ?? 0) + (level.albedo[source + channel] ?? 0);
          }
          for (let channel = 0; channel < 4; channel += 1) {
            direction[channel] =
              (direction[channel] ?? 0) + (level.normal[source + channel] ?? 0) * a;
            plain[3 + channel] = (plain[3 + channel] ?? 0) + (level.normal[source + channel] ?? 0);
          }
        }
      }
      const out = (y * width + x) * 4;
      albedo[out + 3] = alpha / taps;
      for (let channel = 0; channel < 3; channel += 1) {
        albedo[out + channel] =
          weight > 0 ? (color[channel] ?? 0) / weight : (plain[channel] ?? 0) / taps;
      }
      for (let channel = 0; channel < 4; channel += 1) {
        normal[out + channel] =
          weight > 0 ? (direction[channel] ?? 0) / weight : (plain[3 + channel] ?? 0) / taps;
      }
    }
  }
  return { width, height, albedo, normal };
}

/**
 * Rescales the alpha of every view of `level` so the cutout keeps the share of texels it keeps
 * in the same view of `base`.
 */
export function preserveCoverage(
  base: AtlasLevel,
  level: AtlasLevel,
  frame: number,
  index: number,
): void {
  const side = viewSide(frame, index);
  if (side < 2 || frame >> index < 1) return;
  const columns = Math.floor(level.width / side);
  const rows = Math.floor(level.height / side);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const target = keptShare(base.albedo, base.width, column * frame, row * frame, frame, 1);
      if (target <= 0) continue;
      // The kept share grows with the scale: bisect for the scale that matches the target.
      let low = 0.25;
      let high = 8;
      for (let step = 0; step < 20; step += 1) {
        const middle = (low + high) / 2;
        if (
          keptShare(level.albedo, level.width, column * side, row * side, side, middle) < target
        ) {
          low = middle;
        } else {
          high = middle;
        }
      }
      const scale = (low + high) / 2;
      for (let y = row * side; y < (row + 1) * side; y += 1) {
        for (let x = column * side; x < (column + 1) * side; x += 1) {
          const at = (y * level.width + x) * 4 + 3;
          level.albedo[at] = Math.min(1, (level.albedo[at] ?? 0) * scale);
        }
      }
    }
  }
}

/**
 * Rings of texels the colors spread into around the covered ones; farther texels take the view's
 * mean. Bilinear filtering reads one texel past the edge and each level dilates again.
 */
const DILATE_RINGS = 8;

/** Every level from the full size one down to 1 x 1, each dilated, with coverage preserved. */
export function mipChain(base: AtlasLevel, frame: number): AtlasLevel[] {
  const levels: AtlasLevel[] = [base];
  dilate(base, frame, DILATE_RINGS);
  let current = base;
  let index = 0;
  while (current.width > 1 || current.height > 1) {
    index += 1;
    const next = downsample(current);
    preserveCoverage(base, next, frame, index);
    dilate(next, viewSide(frame, index), DILATE_RINGS);
    levels.push(next);
    current = next;
  }
  return levels;
}

function linearToSrgbByte(value: number): number {
  const clamped = Math.min(1, Math.max(0, value));
  const encoded = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
  return Math.round(encoded * 255);
}

function unitByte(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 255);
}

/** The albedo of a level as sRGB color with coverage in alpha. */
export function albedoImage(level: AtlasLevel): RgbaImage {
  const data = new Uint8Array(level.width * level.height * 4);
  for (let index = 0; index < level.width * level.height; index += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      data[index * 4 + channel] = linearToSrgbByte(level.albedo[index * 4 + channel] ?? 0);
    }
    data[index * 4 + 3] = unitByte(level.albedo[index * 4 + 3] ?? 0);
  }
  return { width: level.width, height: level.height, data };
}

/** The normal of a level as `n * 0.5 + 0.5` with occlusion in alpha. */
export function normalImage(level: AtlasLevel): RgbaImage {
  const data = new Uint8Array(level.width * level.height * 4);
  for (let index = 0; index < level.width * level.height; index += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      data[index * 4 + channel] = unitByte((level.normal[index * 4 + channel] ?? 0) * 0.5 + 0.5);
    }
    data[index * 4 + 3] = unitByte(level.normal[index * 4 + 3] ?? 1);
  }
  return { width: level.width, height: level.height, data };
}
