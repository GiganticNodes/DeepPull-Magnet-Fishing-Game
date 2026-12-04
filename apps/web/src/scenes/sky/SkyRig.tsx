import { useEnvironment } from '../../engine/scene/environment.ts';
import { useClearColor, useFog } from '../../engine/scene/scene-look.ts';
import type { EnvironmentSpec, Lightformer } from '../../engine/scene/environment-radiance.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { WORLD_COLORS } from '../shared/materials.ts';
import { Sun } from './Sun.tsx';

/** Where the sun stands in the placeholder sky: high in the south west, late morning. */
const SUN_DIRECTION: readonly [number, number, number] = [-0.45, 0.8, 0.4];

/**
 * The emitters of the environment, as drei's `Lightformer`s placed them: a sky panel, the sun's
 * disc on the sun side, and the grass below. Each faces the origin.
 */
const LIGHTFORMERS: readonly Lightformer[] = [
  { form: 'rect', intensity: 1.6, color: WORLD_COLORS.sky, position: [0, 8, -12], scale: [24, 8] },
  { form: 'circle', intensity: 4, color: WORLD_COLORS.sun, position: [-6, 9, 5], scale: 4 },
  {
    form: 'rect',
    intensity: 0.5,
    color: WORLD_COLORS.grass,
    position: [0, -6, 0],
    scale: [30, 30],
  },
];

/** drei's `environmentIntensity` of the environment. */
const ENVIRONMENT_INTENSITY = 0.5;
/** three's hemisphere light of the placeholder sky. */
const HEMISPHERE_INTENSITY = 1.1;

/**
 * Slot of Task 5 (the living world: day and night, weather). This placeholder is a fixed late
 * morning that already follows ADR 0003: the sky color as background and fog (the fog hides
 * everything at the load radius of the quality preset), one hemisphere light, the one sun, and
 * a small environment for reflections built once from Lightformers, without any HDR file. In
 * PlayCanvas (ADR 0010) the hemisphere light and the Lightformers are one environment, baked on
 * the CPU. Task 5 drives the same pieces from the time of day and the weather.
 */
export function SkyRig() {
  const quality = useWorldStore((state) => state.quality);
  const preset = QUALITY_PRESETS[quality];
  useClearColor(WORLD_COLORS.sky);
  useFog({ color: WORLD_COLORS.sky, near: preset.fogNear, far: preset.loadRadius });
  const environment: EnvironmentSpec = {
    resolution: preset.environmentResolution,
    intensity: ENVIRONMENT_INTENSITY,
    formers: LIGHTFORMERS,
    hemisphere: {
      sky: WORLD_COLORS.sky,
      ground: WORLD_COLORS.hemisphereGround,
      intensity: HEMISPHERE_INTENSITY,
    },
  };
  useEnvironment(environment);
  return <Sun direction={SUN_DIRECTION} color={WORLD_COLORS.sun} intensity={2.4} />;
}
