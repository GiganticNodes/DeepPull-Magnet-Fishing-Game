import type { Pose } from '../world-layout.ts';

/**
 * The merchant's counter scale (C-204, `assets-src/asset for game/town/counter-scale/`): where
 * it stands on his counter and which needle clip it plays. Pure functions; `CounterScale` in
 * `scenes/town` draws it. Decoration only: it follows the merchant, never game state.
 */

/**
 * Where the scale's base stands in the merchant's own frame as the asset lane measured it on
 * the merchant model: Blender axes, origin at the centre of his soles, facing -Y, Z up, on the
 * counter top at 0.900 m. The scale stands unturned in that frame.
 */
export const SCALE_IN_MERCHANT_FRAME = { x: -0.332, y: -0.401, z: 0.9 } as const;

/** The same offset in the frame of the merchant model in the game (glTF axes: +Z forward). */
export function scaleOffsetInModel(): {
  readonly x: number;
  readonly y: number;
  readonly z: number;
} {
  const { x, y, z } = SCALE_IN_MERCHANT_FRAME;
  return { x, y: z, z: -y };
}

/** The scale in the world: its base and heading, for the merchant standing at `merchant`. */
export interface ScalePose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
}

/**
 * Where the scale stands for the merchant's place at his counter (his pose in Town, not where
 * he glances), with his feet at `groundY`. A heading turns the model frame about +Y, so local
 * +Z points along `forwardOf(heading)`.
 */
export function counterScalePose(merchant: Pose, groundY = 0): ScalePose {
  const offset = scaleOffsetInModel();
  const cos = Math.cos(merchant.heading);
  const sin = Math.sin(merchant.heading);
  return {
    x: merchant.x + offset.x * cos + offset.z * sin,
    y: groundY + offset.y,
    z: merchant.z - offset.x * sin + offset.z * cos,
    heading: merchant.heading,
  };
}

/** The merchant's `weigh` clip and the scale's: 151 frames at 30 fps, frames 0 to 150. */
export const WEIGH_FRAMES = 151;
export const WEIGH_FPS = 30;
export const WEIGH_SECONDS = (WEIGH_FRAMES - 1) / WEIGH_FPS;

/** The needle clip and where in it the scale is. */
export type ScaleClip =
  | { readonly clip: 'idle' }
  | {
      readonly clip: 'weigh';
      /** Seconds into the weigh clip: the same time the merchant's weigh clip is at. */
      readonly time: number;
    };

/**
 * The needle clip at `now` for a weigh the merchant started at `startedAt` (both in seconds on
 * one clock): `weigh` at the merchant's own time into the clip while it lasts, `idle` before,
 * after, and without a weigh. Both play from the same start, so they stay in step frame by
 * frame.
 */
export function scaleClipAt(startedAt: number | undefined, now: number): ScaleClip {
  if (startedAt === undefined) return { clip: 'idle' };
  const time = now - startedAt;
  return time >= 0 && time < WEIGH_SECONDS ? { clip: 'weigh', time } : { clip: 'idle' };
}
