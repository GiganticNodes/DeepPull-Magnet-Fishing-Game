import { describe, expect, it } from 'vitest';

import { driveCommand, withBrakesHeld } from './handling.ts';
import { braking, createVehicleLightState, stepVehicleLights } from './vehicle-lights.ts';
import { VEHICLE_SPECS } from './vehicle-specs.ts';

const STEP = 1 / 60;

/** Space at the wheel (`systems/input/space-key.ts`): the brakes held on. */
describe('the brakes held with Space', () => {
  it('cuts the engine and brakes every wheel at least as hard as the full pedal', () => {
    for (const spec of Object.values(VEHICLE_SPECS)) {
      const full = driveCommand(spec, { x: 0, y: -1 }, 20, STEP);
      const throttle = driveCommand(spec, { x: 0.5, y: 1 }, 20, STEP);
      expect(throttle.engineForce).toBeGreaterThan(0);
      const held = withBrakesHeld(spec, throttle, STEP);
      expect(held.engineForce).toBe(0);
      expect(held.brake).toBeGreaterThanOrEqual(full.brake - 1e-9);
      // The driver still steers.
      expect(held.steering).toBe(throttle.steering);
      // A harder brake already asked for (a long descent) stays.
      const strong = { ...full, brake: full.brake * 3 };
      expect(withBrakesHeld(spec, strong, STEP).brake).toBe(strong.brake);
    }
  });

  it('lights the brake lamps while held, at any speed', () => {
    expect(braking({ x: 0, y: 1 }, 20)).toBe(false);
    const state = createVehicleLightState();
    const conditions = { dark: 0, rain: 0, fog: 0 };
    let levels = stepVehicleLights(
      state,
      { engine: true, pedals: { x: 0, y: 1 }, speed: 20, brakesHeld: true },
      conditions,
      1,
    );
    expect(levels.brake).toBe(1);
    levels = stepVehicleLights(
      state,
      { engine: true, pedals: { x: 0, y: 1 }, speed: 20, brakesHeld: false },
      conditions,
      1,
    );
    expect(levels.brake).toBe(0);
  });
});
