/**
 * Euler angles as three.js reads them, for code ported from three (ADR 0010, PORTING.md).
 *
 * three's `Euler(x, y, z, order)` takes radians and an intrinsic rotation order, `XYZ` by
 * default. PlayCanvas's `Quat.setFromEulerAngles(x, y, z)` and `Entity.setEulerAngles` take
 * degrees, and their result equals three's order `ZYX`, not `XYZ`: the two agree only when at most
 * one angle is not zero. Ported code that turns about two or more axes uses `quatFromEuler` with
 * the order the three code named, and gets the same rotation.
 */

/** The rotation orders of three.js. */
export type EulerOrder = 'XYZ' | 'YXZ' | 'ZXY' | 'ZYX' | 'YZX' | 'XZY';

/** Anything with writable quaternion components: a PlayCanvas `Quat`, or a plain object. */
export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

/**
 * Writes the rotation of three's `Euler(x, y, z, order)` (radians) into `out` and returns `out`.
 * The formulas are three's `Quaternion.setFromEuler`.
 */
export function quatFromEuler<Out extends QuatLike>(
  out: Out,
  x: number,
  y: number,
  z: number,
  order: EulerOrder = 'XYZ',
): Out {
  const c1 = Math.cos(x / 2);
  const c2 = Math.cos(y / 2);
  const c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2);
  const s2 = Math.sin(y / 2);
  const s3 = Math.sin(z / 2);
  switch (order) {
    case 'XYZ':
      out.x = s1 * c2 * c3 + c1 * s2 * s3;
      out.y = c1 * s2 * c3 - s1 * c2 * s3;
      out.z = c1 * c2 * s3 + s1 * s2 * c3;
      out.w = c1 * c2 * c3 - s1 * s2 * s3;
      break;
    case 'YXZ':
      out.x = s1 * c2 * c3 + c1 * s2 * s3;
      out.y = c1 * s2 * c3 - s1 * c2 * s3;
      out.z = c1 * c2 * s3 - s1 * s2 * c3;
      out.w = c1 * c2 * c3 + s1 * s2 * s3;
      break;
    case 'ZXY':
      out.x = s1 * c2 * c3 - c1 * s2 * s3;
      out.y = c1 * s2 * c3 + s1 * c2 * s3;
      out.z = c1 * c2 * s3 + s1 * s2 * c3;
      out.w = c1 * c2 * c3 - s1 * s2 * s3;
      break;
    case 'ZYX':
      out.x = s1 * c2 * c3 - c1 * s2 * s3;
      out.y = c1 * s2 * c3 + s1 * c2 * s3;
      out.z = c1 * c2 * s3 - s1 * s2 * c3;
      out.w = c1 * c2 * c3 + s1 * s2 * s3;
      break;
    case 'YZX':
      out.x = s1 * c2 * c3 + c1 * s2 * s3;
      out.y = c1 * s2 * c3 + s1 * c2 * s3;
      out.z = c1 * c2 * s3 - s1 * s2 * c3;
      out.w = c1 * c2 * c3 - s1 * s2 * s3;
      break;
    case 'XZY':
      out.x = s1 * c2 * c3 - c1 * s2 * s3;
      out.y = c1 * s2 * c3 - s1 * c2 * s3;
      out.z = c1 * c2 * s3 + s1 * s2 * c3;
      out.w = c1 * c2 * c3 + s1 * s2 * s3;
      break;
  }
  return out;
}
