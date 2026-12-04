import { linearColor } from '../math/color.ts';

/**
 * The environment light of the world as data (ADR 0003, ADR 0010): what drei's `Environment`
 * with `Lightformer`s rendered into a cube map, plus three's `hemisphereLight`, which PlayCanvas
 * does not have. Pure: it answers the light arriving from a direction, and `environment.ts` fills
 * a cube map with it for PlayCanvas's environment lighting.
 */

/** A flat emitter facing the origin, as drei's `Lightformer` (whose default target is the origin). */
export interface Lightformer {
  readonly form: 'rect' | 'circle';
  /** `#rrggbb`, sRGB like three colors. */
  readonly color: string;
  readonly intensity: number;
  readonly position: readonly [number, number, number];
  /** A 1 m square or a 1 m wide disc scaled by this; a number scales both sides. */
  readonly scale: number | readonly [number, number];
}

export interface HemisphereLight {
  readonly sky: string;
  readonly ground: string;
  /** three's `HemisphereLight.intensity`. */
  readonly intensity: number;
}

export interface EnvironmentSpec {
  /** Side of each cube face in texels (the quality preset's `environmentResolution`). */
  readonly resolution: number;
  readonly formers: readonly Lightformer[];
  /** drei's `environmentIntensity`: scales the formers. */
  readonly intensity?: number;
  /**
   * three's hemisphere light, baked in as a sky and a ground half. Irradiance from such a split
   * sphere is exactly three's hemisphere term, `mix(ground, sky, 0.5 + 0.5 * n.y)`, so diffuse
   * light matches; unlike three, glossy surfaces also reflect it a little.
   */
  readonly hemisphere?: HemisphereLight;
}

type Vec = readonly [number, number, number];

function normalize([x, y, z]: Vec): Vec {
  const length = Math.hypot(x, y, z);
  return length === 0 ? [0, 0, 0] : [x / length, y / length, z / length];
}

function dot(a: Vec, b: Vec): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec, b: Vec): Vec {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** A former prepared for many lookups: its plane, axes, and linear radiance. */
interface PreparedFormer {
  readonly form: Lightformer['form'];
  readonly center: Vec;
  readonly normal: Vec;
  readonly right: Vec;
  readonly up: Vec;
  readonly halfWidth: number;
  readonly halfHeight: number;
  readonly radiance: Vec;
}

function prepare(former: Lightformer, scale: number): PreparedFormer {
  const center = former.position;
  // The plane faces the origin, as `lookAt(0, 0, 0)` turns it.
  const normal = normalize([-center[0], -center[1], -center[2]]);
  const worldUp: Vec = Math.abs(normal[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0];
  const right = normalize(cross(worldUp, normal));
  const up = cross(normal, right);
  const [width, height] =
    typeof former.scale === 'number' ? [former.scale, former.scale] : former.scale;
  const [r, g, b] = linearColor(former.color);
  const power = former.intensity * scale;
  return {
    form: former.form,
    center,
    normal,
    right,
    up,
    halfWidth: width / 2,
    halfHeight: height / 2,
    radiance: [r * power, g * power, b * power],
  };
}

/** Radiance lookups for one environment. */
export class EnvironmentRadiance {
  private readonly formers: readonly PreparedFormer[];
  private readonly sky: Vec;
  private readonly ground: Vec;

  constructor(spec: EnvironmentSpec) {
    const scale = spec.intensity ?? 1;
    this.formers = spec.formers.map((former) => prepare(former, scale));
    const hemisphere = spec.hemisphere;
    if (hemisphere === undefined) {
      this.sky = [0, 0, 0];
      this.ground = [0, 0, 0];
    } else {
      // three lights diffuse surfaces with albedo * color * intensity / pi from a hemisphere
      // light; PlayCanvas lights them with albedo * the mean radiance of the environment.
      const weight = hemisphere.intensity / Math.PI;
      const [sr, sg, sb] = linearColor(hemisphere.sky);
      const [gr, gg, gb] = linearColor(hemisphere.ground);
      this.sky = [sr * weight, sg * weight, sb * weight];
      this.ground = [gr * weight, gg * weight, gb * weight];
    }
  }

  /**
   * The linear radiance arriving from world direction `(x, y, z)` (need not be normalized),
   * written into `out` at `offset`. The nearest former along the ray wins.
   */
  sample(x: number, y: number, z: number, out: Float32Array | number[], offset = 0): void {
    const direction = normalize([x, y, z]);
    const base = direction[1] >= 0 ? this.sky : this.ground;
    let r = base[0];
    let g = base[1];
    let b = base[2];
    let nearest = Infinity;
    for (const former of this.formers) {
      const facing = dot(direction, former.normal);
      // The ray must meet the plane in front of the origin.
      if (facing >= 0) continue;
      const distance = dot(former.center, former.normal) / facing;
      if (distance <= 0 || distance >= nearest) continue;
      const hit: Vec = [
        direction[0] * distance - former.center[0],
        direction[1] * distance - former.center[1],
        direction[2] * distance - former.center[2],
      ];
      const across = dot(hit, former.right);
      const along = dot(hit, former.up);
      const inside =
        former.form === 'rect'
          ? Math.abs(across) <= former.halfWidth && Math.abs(along) <= former.halfHeight
          : (across / former.halfWidth) ** 2 + (along / former.halfHeight) ** 2 <= 1;
      if (!inside) continue;
      nearest = distance;
      r = base[0] + former.radiance[0];
      g = base[1] + former.radiance[1];
      b = base[2] + former.radiance[2];
    }
    out[offset] = r;
    out[offset + 1] = g;
    out[offset + 2] = b;
  }
}

/**
 * The world direction a texel of a cube face shows. Faces in WebGL order (+X, -X, +Y, -Y, +Z,
 * -Z); `u` and `v` from -1 to 1, left to right and top to bottom. PlayCanvas samples cube maps
 * with the X axis mirrored, so the direction comes back with its X negated to match.
 */
export function cubeTexelDirection(face: number, u: number, v: number): Vec {
  let direction: Vec;
  switch (face) {
    case 0:
      direction = [1, -v, -u];
      break;
    case 1:
      direction = [-1, -v, u];
      break;
    case 2:
      direction = [u, 1, v];
      break;
    case 3:
      direction = [u, -1, -v];
      break;
    case 4:
      direction = [u, -v, 1];
      break;
    default:
      direction = [-u, -v, -1];
  }
  return [-direction[0], direction[1], direction[2]];
}
