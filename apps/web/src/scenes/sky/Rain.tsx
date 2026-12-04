import { useParent } from '@playcanvas/react/hooks';
import {
  BLEND_NORMAL,
  Curve,
  CurveSet,
  EMITTERSHAPE_BOX,
  Entity,
  PARTICLEORIENTATION_WORLD,
  Vec3,
  type AppBase,
  type ParticleSystemComponent,
} from 'playcanvas';
import { useLayoutEffect, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { RAD_TO_DEG } from '../../engine/math/scalar.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import type { Quality } from '../../systems/quality.ts';
import { stepWetness } from '../../systems/weather/rain-intensity.ts';
import { lakeSite } from '../../systems/world-layout.ts';
import { rippleRingTexture } from './particle-textures.ts';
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
import {
  RAIN_STEPS,
  RIPPLE_REACH_METERS,
  nearestLake,
  rainStep,
  spawnInterval,
} from './weather-effects.ts';
import { setWetness } from './wet-surfaces.ts';

/** Ripples alive on the nearest lake at full rain, per quality preset. */
const RIPPLES: Readonly<Record<Quality, number>> = { low: 80, medium: 160, high: 260 };
const RIPPLE_SECONDS = 0.9;
/** The streaks' clock wraps here, in seconds: a wrap only shuffles the drops once. */
const STREAK_CLOCK_WRAP = 600;
/** A camera that moved faster than this between two frames jumped: it does not slant the rain. */
const CAMERA_JUMP_SPEED = 70;
/** How quickly the slant follows the camera's speed: higher is snappier. */
const SLANT_RATE = 6;

interface RainParts {
  readonly streaks: RainStreaks;
  readonly ripples: Entity;
  readonly rippleCount: number;
}

function system(entity: Entity): ParticleSystemComponent | undefined {
  return entity.particlesystem ?? undefined;
}

function buildRain(app: AppBase, quality: Quality): RainParts {
  const device = app.graphicsDevice;
  const streaks = new RainStreaks(app, STREAK_CAPACITY[quality]);

  const rippleCount = RIPPLES[quality];
  const site = lakeSite(1);
  const ripples = new Entity('rain-ripples', app);
  ripples.addComponent('particlesystem', {
    numParticles: rippleCount,
    lifetime: RIPPLE_SECONDS,
    rate: spawnInterval(rippleCount, RIPPLE_SECONDS, 1),
    rate2: spawnInterval(rippleCount, RIPPLE_SECONDS, 1),
    emitterShape: EMITTERSHAPE_BOX,
    // The fishing grid's square: water everywhere in it.
    emitterExtents: new Vec3(site.size, 0, site.size),
    scaleGraph: new Curve([0, 0.08, 1, 0.75]),
    alphaGraph: new Curve([0, 0.45, 1, 0]),
    colorGraph: new CurveSet([
      [0, 0.85],
      [0, 0.9],
      [0, 0.95],
    ]),
    colorMap: rippleRingTexture(device),
    blendType: BLEND_NORMAL,
    depthWrite: false,
    lighting: false,
    orientation: PARTICLEORIENTATION_WORLD,
    particleNormal: new Vec3(0, 1, 0),
    localSpace: false,
    loop: true,
    preWarm: true,
    autoPlay: true,
  });
  ripples.enabled = false;
  return { streaks, ripples, rippleCount };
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
 * rings spread on the water of the nearest lake; splashes land near the camera
 * (`RainSplashes.tsx`); the sky darkens and the mist closes in (`sky-look.ts`). How hard it
 * rains comes from the weather (`rain-intensity.ts`), how much is drawn from the quality preset
 * and the player's rain detail. Purely visual: it never reads game state.
 */
export function Rain() {
  const { app } = useEngine();
  const parent = useParent();
  const quality = useWorldStore((state) => state.quality);
  const parts = useRef<RainParts | undefined>(undefined);
  const shown = useRef({ step: -1, lake: 0 });
  const motion = useRef({ time: 0, wetness: 0, known: false });

  useLayoutEffect(() => {
    const built = buildRain(app, quality);
    parent.addChild(built.streaks.entity);
    parent.addChild(built.ripples);
    parts.current = built;
    shown.current = { step: -1, lake: 0 };
    motion.current.known = false;
    return () => {
      parts.current = undefined;
      built.streaks.destroy();
      built.ripples.destroy();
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

    // The rings on the water: their amount moves in a few steps, each a rebuild of the system.
    const step = rainStep(strength);
    if (step !== shown.current.step) {
      shown.current.step = step;
      const ripples = system(built.ripples);
      if (step > 0 && ripples !== undefined) {
        const interval = spawnInterval(built.rippleCount, RIPPLE_SECONDS, step / RAIN_STEPS);
        ripples.rate = interval;
        ripples.rate2 = interval;
      }
    }
    const lake = step > 0 ? nearestLake(at.x, at.z, RIPPLE_REACH_METERS) : undefined;
    built.ripples.enabled = lake !== undefined;
    if (lake !== undefined && lake !== shown.current.lake) {
      shown.current.lake = lake;
      const site = lakeSite(lake);
      built.ripples.setPosition(site.center.x, site.waterLevel + 0.03, site.center.z);
      built.ripples.setEulerAngles(0, site.heading * RAD_TO_DEG, 0);
    }
  });

  return null;
}
