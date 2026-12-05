import { useParent } from '@playcanvas/react/hooks';
import { Vec3, type AppBase } from 'playcanvas';
import { useLayoutEffect, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import type { Quality } from '../../systems/quality.ts';
import { stepWetness } from '../../systems/weather/rain-intensity.ts';
import {
  STREAK_CAPACITY,
  cabinBox,
  createRainParams,
  rainParams,
  streakColor,
  streakVector,
  volumeCenter,
  type CabinBox,
} from './rain-look.ts';
import { RainStreaks } from './rain-streaks.ts';
import { SKY } from './sky-state.ts';
import { setWetness } from './wet-surfaces.ts';

/** The streaks' clock wraps here, in seconds: a wrap only shuffles the drops once. */
const STREAK_CLOCK_WRAP = 600;
/** A camera that moved faster than this between two frames jumped: it does not slant the rain. */
const CAMERA_JUMP_SPEED = 70;
/** How quickly the slant follows the camera's speed: higher is snappier. */
const SLANT_RATE = 6;

interface RainParts {
  readonly streaks: RainStreaks;
}

function buildRain(app: AppBase, quality: Quality): RainParts {
  const streaks = new RainStreaks(app, STREAK_CAPACITY[quality]);
  return { streaks };
}

// Scratch values of the frame loop: one rain exists, and nothing here allocates per frame.
const PARAMS = createRainParams();
const CENTER = { x: 0, y: 0, z: 0 };
const STREAK = { x: 0, y: 0, z: 0 };
const VELOCITY = { x: 0, y: 0, z: 0 };
const LAST_CAMERA = new Vec3();
const CABIN: CabinBox = { x: 0, y: 0, z: 0, heading: 0, halfWidth: 0, height: 0, halfLength: 0 };
const COLOR: [number, number, number] = [0, 0, 0];

/** Eases `VELOCITY` toward the camera's velocity over the last frame. */
function followCamera(at: Readonly<Vec3>, delta: number, known: boolean): void {
  if (!known || delta <= 0) {
    VELOCITY.x = 0;
    VELOCITY.y = 0;
    VELOCITY.z = 0;
    return;
  }
  let x = (at.x - LAST_CAMERA.x) / delta;
  let y = (at.y - LAST_CAMERA.y) / delta;
  let z = (at.z - LAST_CAMERA.z) / delta;
  if (Math.hypot(x, y, z) > CAMERA_JUMP_SPEED) {
    x = 0;
    y = 0;
    z = 0;
  }
  const k = 1 - Math.exp(-SLANT_RATE * delta);
  VELOCITY.x += (x - VELOCITY.x) * k;
  VELOCITY.y += (y - VELOCITY.y) * k;
  VELOCITY.z += (z - VELOCITY.z) * k;
}

/**
 * Rain (PRD 5.3), in the manner of the open-world games of the 2000s: a mood more than a
 * curtain. Thin, faint streaks fall in a volume that follows the camera (`rain-streaks.ts`,
 * one draw call), slanted by the wind and by the camera's own motion when driving, never inside
 * the vehicle's cabin; the ground soaks and shines (`wet-surfaces.ts`) and dries slowly after;
 * rings spread on the water (`scenes/water`, by the rain's strength); splashes land near the camera
 * (`RainSplashes.tsx`); the sky darkens and the mist closes in (`sky-look.ts`). How hard it
 * rains comes from the weather (`rain-intensity.ts`), how much is drawn from the quality preset
 * and the player's rain detail. Purely visual: it never reads game state.
 */
export function Rain() {
  const { app } = useEngine();
  const parent = useParent();
  const quality = useWorldStore((state) => state.quality);
  const parts = useRef<RainParts | undefined>(undefined);
  const motion = useRef({ time: 0, wetness: 0, known: false });

  useLayoutEffect(() => {
    const built = buildRain(app, quality);
    parent.addChild(built.streaks.entity);
    parts.current = built;
    motion.current.known = false;
    return () => {
      parts.current = undefined;
      built.streaks.destroy();
    };
  }, [app, parent, quality]);

  // The ground dries at once when the sky goes away (the world unmounts).
  useLayoutEffect(
    () => () => {
      setWetness(0);
    },
    [],
  );

  useFrame(({ camera }, delta) => {
    const built = parts.current;
    if (built === undefined) return;
    const strength = SKY.rainStrength;
    const world = useWorldStore.getState();
    rainParams(strength, world.quality, useSettingsStore.getState().rainDetail, PARAMS);

    // The ground soaks and dries.
    const state = motion.current;
    state.wetness = stepWetness(state.wetness, strength, delta);
    setWetness(state.wetness);

    // The streaks around the camera, slanted by its motion.
    const at = camera.getPosition();
    followCamera(at, delta, state.known);
    LAST_CAMERA.copy(at);
    state.known = true;
    state.time = (state.time + delta) % STREAK_CLOCK_WRAP;
    if (PARAMS.count > 0) {
      const forward = camera.forward;
      volumeCenter(at, forward.x, forward.z, CENTER);
      streakVector(PARAMS, VELOCITY, STREAK);
      cabinBox(
        vehicleTelemetry,
        vehicleTelemetry.present ? VEHICLE_SPECS[world.vehicleClass] : undefined,
        CABIN,
      );
      streakColor(SKY.fogColor, COLOR);
    }
    built.streaks.update(PARAMS, state.time, CENTER, STREAK, CABIN, COLOR);
  });

  return null;
}
