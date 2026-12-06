import { describe, expect, it } from 'vitest';

import {
  FIRM_SLOPE,
  GROUND_NOTE_SECONDS,
  RECOVERY_LIFT_METERS,
  REFALL_SECONDS,
  STAND_IN_METERS,
  createGroundMemory,
  fallRecovery,
  forgetGround,
  isFirmGround,
  noteGround,
  restingHeight,
  type GroundReading,
} from './fall-recovery.ts';
import type { GroundPose } from './route.ts';

const FIRM: GroundReading = {
  x: 120,
  y: 0.4,
  z: 1180,
  heading: 0.6,
  allWheelsDown: true,
  slope: 0.02,
  upright: 0.99,
  inWater: false,
};

/** Where the vehicle was parked: the old destination of every fall. */
const PARKING: GroundPose = { x: 0, y: 0, z: 0, heading: 0, pitch: 0 };
const parking = () => PARKING;

describe('the ground a fallen vehicle goes back to', () => {
  it('is the last firm ground near the fall, not the parking place', () => {
    const memory = createGroundMemory();
    noteGround(memory, FIRM, 10);
    // Driving on, it reaches firm ground farther on, then falls through a hole.
    noteGround(memory, { ...FIRM, x: 126, z: 1184 }, 10 + GROUND_NOTE_SECONDS);
    const back = fallRecovery(memory, 12, parking);
    expect(back).toEqual({
      x: 126,
      y: FIRM.y + RECOVERY_LIFT_METERS,
      z: 1184,
      heading: 0.6,
      pitch: 0,
    });
    expect(Math.hypot(back.x - 126, back.z - 1184)).toBeLessThan(1);
  });

  it('notes only firm ground: all wheels down, dry, about level, and upright', () => {
    expect(isFirmGround(FIRM)).toBe(true);
    expect(isFirmGround({ ...FIRM, allWheelsDown: false })).toBe(false);
    expect(isFirmGround({ ...FIRM, inWater: true })).toBe(false);
    expect(isFirmGround({ ...FIRM, slope: FIRM_SLOPE + 0.05 })).toBe(false);
    expect(isFirmGround({ ...FIRM, upright: 0.5 })).toBe(false);
    const memory = createGroundMemory();
    noteGround(memory, FIRM, 1);
    // A wheel off a ledge just before the fall: the firm spot before it stays.
    noteGround(memory, { ...FIRM, x: 140, allWheelsDown: false }, 2);
    expect(fallRecovery(memory, 3, parking).x).toBe(FIRM.x);
  });

  it('notes at most every quarter second', () => {
    const memory = createGroundMemory();
    noteGround(memory, FIRM, 5);
    noteGround(memory, { ...FIRM, x: 121 }, 5 + GROUND_NOTE_SECONDS / 2);
    expect(memory.pose?.x).toBe(FIRM.x);
    noteGround(memory, { ...FIRM, x: 122 }, 5 + GROUND_NOTE_SECONDS);
    expect(memory.pose?.x).toBe(122);
  });

  it('keeps the parking place (or the route) as the last resort', () => {
    // Nothing noted yet.
    expect(fallRecovery(createGroundMemory(), 1, parking)).toBe(PARKING);
    // Falling again right after being put back: the spot keeps failing.
    const memory = createGroundMemory();
    noteGround(memory, FIRM, 1);
    expect(fallRecovery(memory, 2, parking)).not.toBe(PARKING);
    forgetGround(memory);
    noteGround(memory, FIRM, 3);
    expect(fallRecovery(memory, 2 + REFALL_SECONDS - 0.5, parking)).toBe(PARKING);
    // Then it starts fresh.
    noteGround(memory, FIRM, 20);
    expect(fallRecovery(memory, 21, parking)).not.toBe(PARKING);
  });

  it('forgets the noted ground when the vehicle is placed elsewhere', () => {
    const memory = createGroundMemory();
    noteGround(memory, FIRM, 1);
    forgetGround(memory);
    expect(fallRecovery(memory, 9, parking)).toBe(PARKING);
  });
});

describe('the height a stopped vehicle stands at', () => {
  it('is the terrain where it stands on the terrain', () => {
    expect(restingHeight(0.04, 0)).toBe(0);
    expect(restingHeight(-STAND_IN_METERS, 0)).toBe(0);
  });

  it('is its own on ground the terrain only stands in for, not inside it', () => {
    // The City River embankment: 1.37 m over the terrain's height of 0 there.
    expect(restingHeight(1.37, 0)).toBe(1.37);
    // The river bed under the stand in.
    expect(restingHeight(-3.97, 0)).toBe(-3.97);
  });
});
