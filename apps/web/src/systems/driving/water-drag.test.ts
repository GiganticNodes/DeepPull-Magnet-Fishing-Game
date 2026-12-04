import { describe, expect, it } from 'vitest';

import { DRY_DRIVE, hubDepth, inWater, stallDepth, waterDrive } from './water-drag.ts';
import { VEHICLE_SPECS } from './vehicle-specs.ts';

const CAR = VEHICLE_SPECS[1];

describe('a vehicle in water', () => {
  it('drives as on land out of the water', () => {
    expect(waterDrive(CAR, undefined, false)).toBe(DRY_DRIVE);
    expect(waterDrive(CAR, -0.4, false)).toBe(DRY_DRIVE);
  });

  it('is held back a little below the hubs, hard over them', () => {
    const shallow = waterDrive(CAR, hubDepth(CAR) * 0.5, false);
    const hubs = waterDrive(CAR, hubDepth(CAR) + 0.01, false);
    expect(shallow.engineShare).toBeGreaterThan(0.8);
    expect(shallow.drag).toBeLessThan(0.5);
    expect(hubs.engineShare).toBeLessThan(0.5);
    expect(hubs.drag).toBeGreaterThan(1.4);
    expect(hubs.stalled).toBe(false);
  });

  it('drowns the engine when the water reaches the doors, every class', () => {
    for (const spec of Object.values(VEHICLE_SPECS)) {
      expect(stallDepth(spec)).toBeGreaterThan(hubDepth(spec));
      const drowned = waterDrive(spec, stallDepth(spec), false);
      expect(drowned).toMatchObject({ engineShare: 0, stalled: true });
    }
  });

  it('keeps a drowned engine off until the water is below the hubs again', () => {
    expect(waterDrive(CAR, hubDepth(CAR) + 0.02, true).stalled).toBe(true);
    const out = waterDrive(CAR, hubDepth(CAR) - 0.02, true);
    expect(out.stalled).toBe(false);
    expect(out.engineShare).toBeGreaterThan(0);
  });

  it('cuts the engine force and adds the water to the brakes', () => {
    const command = { engineForce: 1000, brake: 2, steering: 0.2 };
    expect(inWater(command, CAR, DRY_DRIVE, 1 / 60)).toBe(command);
    const drowned = inWater(command, CAR, waterDrive(CAR, 2, false), 1 / 60);
    expect(drowned.engineForce).toBe(0);
    expect(drowned.brake).toBeGreaterThan(2);
    expect(drowned.steering).toBe(0.2);
  });
});
