import { describe, expect, it } from 'vitest';

import { TOWN_FOOTING_SLACK, nearestFooting, townFooting } from './animal-footing.ts';

const GROUND = { height: 0.02, solid: false, moving: false };

describe('townFooting', () => {
  it('stands on the terrain, a road, and a low slab or kerb', () => {
    expect(townFooting(0, GROUND)).toBe(0.02);
    expect(townFooting(0, { ...GROUND, height: TOWN_FOOTING_SLACK - 0.01 })).toBeCloseTo(0.19);
  });

  it('never stands on a vehicle, a roof, a prop, or a counter', () => {
    // A pickup's roof rack: a collider on a moving body, high above the terrain.
    expect(townFooting(0, { height: 1.9, solid: false, moving: true })).toBeUndefined();
    // Even a low part of a vehicle (a bumper step) is not ground.
    expect(townFooting(0, { height: 0.1, solid: false, moving: true })).toBeUndefined();
    // A bench, a counter, a building roof: solids.
    expect(townFooting(0, { height: 0.45, solid: true, moving: false })).toBeUndefined();
    expect(townFooting(0, { height: 0.05, solid: true, moving: false })).toBeUndefined();
    // Anything else well above the terrain (a roof that kept the default groups).
    expect(townFooting(0, { ...GROUND, height: 2.4 })).toBeUndefined();
    expect(townFooting(0, undefined)).toBeUndefined();
  });
});

describe('nearestFooting', () => {
  it('keeps an animal that stands on ground where it is', () => {
    expect(nearestFooting(3, 4, () => 0.1)).toEqual({ x: 3, y: 0.1, z: 4 });
  });

  it('sets an animal found on a parked vehicle down on the ground beside it', () => {
    // A vehicle box of 1.7 by 3.9 meters at the origin: no footing inside it.
    const ground = (x: number, z: number): number | undefined =>
      Math.abs(x) < 0.85 + 0.2 && Math.abs(z) < 1.95 + 0.2 ? undefined : 0;
    const beside = nearestFooting(0.2, 0.5, ground);
    expect(beside).toBeDefined();
    if (beside === undefined) return;
    expect(beside.y).toBe(0);
    expect(ground(beside.x, beside.z)).toBe(0);
    // Right beside the vehicle's side, not far away.
    expect(Math.hypot(beside.x - 0.2, beside.z - 0.5)).toBeLessThan(1.5);
  });

  it('gives up when there is no ground within reach, so the caller sends it home', () => {
    expect(nearestFooting(0, 0, () => undefined)).toBeUndefined();
  });
});
