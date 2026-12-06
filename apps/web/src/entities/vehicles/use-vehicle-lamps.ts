import { useState, type RefObject } from 'react';

import { useFrame } from '../../engine/host/engine-context.ts';
import { NIGHT_LIGHT_BUDGET } from '../../scenes/sky/light-budget.ts';
import { SKY } from '../../scenes/sky/sky-state.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { isBoarding } from '../../systems/driving/boarding.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import {
  createVehicleLightState,
  stepVehicleLights,
  type LampLevels,
  type LightConditions,
} from '../../systems/driving/vehicle-lights.ts';
import type { VehicleMachine } from '../../systems/driving/vehicle-step.ts';
import { isHeld, readMove } from '../../systems/input/input.ts';
import { morningFog } from '../../systems/time-of-day/clock.ts';
import type { VehicleParts } from './vehicle-parts.ts';

/** The weather and hour of this frame, written before the lamps read it. */
const CONDITIONS: { dark: number; rain: number; fog: number } & LightConditions = {
  dark: 0,
  rain: 0,
  fog: 0,
};

/** Every lamp off: `window.__deepPullLampsOff = true` in development, for before and after checks. */
const OFF: LampLevels = { head: 0, brake: 0, reverse: 0 };

/** True while a development build asks for the lamps off (`window.__deepPullLampsOff`). */
function lampsOffForDevelopment(): boolean {
  if (!import.meta.env.DEV) return false;
  return (window as { __deepPullLampsOff?: boolean }).__deepPullLampsOff === true;
}

/**
 * Drives the lamps of the player's vehicle every frame (`systems/driving/vehicle-lights.ts`):
 * the engine runs while the player sits at the wheel (not while getting in or out, not on the
 * tow); the pedals are read only while the player drives by hand. The sky (`SKY`) is written
 * at its own earlier frame priority, so this reads the hour and weather of this frame.
 */
export function useVehicleLamps(
  parts: RefObject<VehicleParts | null>,
  machine: VehicleMachine,
): void {
  const [state] = useState(createVehicleLightState);
  useFrame(({ camera }, delta) => {
    const world = useWorldStore.getState();
    const engine =
      world.mode === 'driving' &&
      !isBoarding() &&
      machine.bodyMode !== undefined &&
      machine.bodyMode !== 'tow';
    CONDITIONS.dark = SKY.lampGlow;
    CONDITIONS.rain = SKY.rainStrength;
    CONDITIONS.fog = morningFog(SKY.hour);
    const levels = stepVehicleLights(
      state,
      {
        engine,
        pedals: machine.bodyMode === 'drive' ? readMove() : undefined,
        speed: vehicleTelemetry.speed,
        brakesHeld: machine.bodyMode === 'drive' && isHeld('throw'),
        // At the wheel, the gear and the brake pedal of the vehicle's own step.
        gear: machine.bodyMode === 'drive' ? machine.intent.gear : undefined,
        braking: machine.bodyMode === 'drive' ? machine.intent.braking : undefined,
      },
      CONDITIONS,
      delta,
    );
    parts.current?.lamps?.update(
      lampsOffForDevelopment() ? OFF : levels,
      SKY.lampGlow,
      NIGHT_LIGHT_BUDGET[world.quality].headlampBeams,
      camera.getPosition(),
    );
  });
}
