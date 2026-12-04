import type { EnvironmentSpec, Lightformer } from '../../engine/scene/environment-radiance.ts';
import { createSkyLook, hexOf, type SkyLook } from '../../systems/time-of-day/sky-look.ts';
import { WORLD_COLORS } from '../shared/materials.ts';

/**
 * The look of the sky this frame, shared by the parts of the sky (the sun, the night lights,
 * the rain, the fireflies) and the animals. `SkyRig` writes it first thing every frame
 * (`SKY_PRIORITY`); everyone else only reads it, inside their own frame callbacks.
 */
export const SKY: SkyLook = createSkyLook();

/** `SkyRig` updates `SKY` at this frame priority: after physics, before default callbacks. */
export const SKY_PRIORITY = -10;

/** How far from the origin the sun's disc hangs among the emitters, in meters. */
const DISC_DISTANCE = 12;
/** Height of the hemisphere light at midday, by which the ground emitter is scaled. */
const DAY_HEMISPHERE = 1.1;

/**
 * The environment of a look: the emitters of the placeholder sky (a sky panel in the north, the
 * sun's disc, the grass below), now colored by the hour and the weather, the disc standing where
 * the light comes from, and the hemisphere light of the hour.
 */
export function environmentSpecOf(look: Readonly<SkyLook>, resolution: number): EnvironmentSpec {
  const [x, y, z] = look.lightDirection;
  const formers: Lightformer[] = [
    {
      form: 'rect',
      intensity: 1.6,
      color: hexOf(look.skyColor),
      position: [0, 8, -12],
      scale: [24, 8],
    },
    {
      form: 'circle',
      intensity: look.discIntensity,
      color: hexOf(look.discColor),
      position: [x * DISC_DISTANCE, Math.max(y, 0.05) * DISC_DISTANCE, z * DISC_DISTANCE],
      scale: 4,
    },
    {
      form: 'rect',
      intensity: 0.5 * Math.min(1, look.hemisphereIntensity / DAY_HEMISPHERE),
      color: WORLD_COLORS.grass,
      position: [0, -6, 0],
      scale: [30, 30],
    },
  ];
  return {
    resolution,
    intensity: look.environmentIntensity,
    formers,
    hemisphere: {
      sky: hexOf(look.hemisphereSky),
      ground: hexOf(look.hemisphereGround),
      intensity: look.hemisphereIntensity,
    },
  };
}
