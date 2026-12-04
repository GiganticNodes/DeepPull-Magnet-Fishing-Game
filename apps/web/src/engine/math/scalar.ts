/**
 * Scalar helpers that three's `MathUtils` gave the code before the migration (ADR 0010).
 * PlayCanvas has `math.lerp`, `math.clamp`, and `math.DEG_TO_RAD`, but no frame rate independent
 * damping, so it lives here with the same formula as three's `MathUtils.damp`.
 */

/** Linear interpolation from `a` to `b` by `t`. */
export function lerp(a: number, b: number, t: number): number {
  return (1 - t) * a + t * b;
}

/**
 * Moves `current` toward `target` in a way that does not depend on the frame rate: `lambda` is
 * how snappy, `delta` the seconds of the frame. Same as three's `MathUtils.damp`.
 */
export function damp(current: number, target: number, lambda: number, delta: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * delta));
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;
