import { Environment, Lightformer } from '@react-three/drei';

import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { WORLD_COLORS } from '../shared/materials.ts';
import { Sun } from './Sun.tsx';

/** Where the sun stands in the placeholder sky: high in the south west, late morning. */
const SUN_DIRECTION: readonly [number, number, number] = [-0.45, 0.8, 0.4];

/**
 * Slot of Task 5 (the living world: day and night, weather). This placeholder is a fixed late
 * morning that already follows ADR 0003: the sky color as background and fog (the fog hides
 * everything at the load radius of the quality preset), one hemisphere light, the one sun, and
 * a small environment for reflections built once from Lightformers, without any HDR file.
 * Task 5 drives the same pieces from the time of day and the weather.
 */
export function SkyRig() {
  const quality = useWorldStore((state) => state.quality);
  const preset = QUALITY_PRESETS[quality];
  return (
    <>
      <color attach="background" args={[WORLD_COLORS.sky]} />
      <fog attach="fog" args={[WORLD_COLORS.sky, preset.fogNear, preset.loadRadius]} />
      <hemisphereLight args={[WORLD_COLORS.sky, WORLD_COLORS.hemisphereGround, 1.1]} />
      <Sun direction={SUN_DIRECTION} color={WORLD_COLORS.sun} intensity={2.4} />
      <Environment frames={1} resolution={preset.environmentResolution} environmentIntensity={0.5}>
        <Lightformer
          form="rect"
          intensity={1.6}
          color={WORLD_COLORS.sky}
          position={[0, 8, -12]}
          scale={[24, 8, 1]}
        />
        <Lightformer
          form="circle"
          intensity={4}
          color={WORLD_COLORS.sun}
          position={[-6, 9, 5]}
          scale={4}
        />
        <Lightformer
          form="rect"
          intensity={0.5}
          color={WORLD_COLORS.grass}
          position={[0, -6, 0]}
          rotation-x={Math.PI / 2}
          scale={[30, 30, 1]}
        />
      </Environment>
    </>
  );
}
