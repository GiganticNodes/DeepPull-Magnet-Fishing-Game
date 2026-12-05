import { describe, expect, it } from 'vitest';

import { damp } from '../../engine/math/scalar.ts';
import { EASED_CAMERA_FLOOR_METERS, cameraOverGround } from './camera-floor.ts';

/** A ridge 8 m high across x = 0, 12 m wide at its foot. */
function ridge(x: number): number {
  return 8 * Math.max(0, 1 - (x / 6) ** 2);
}

const GOAL_CLEARANCE = 0.4;
const DAMPING = 6;
const FRAME = 1 / 60;

/**
 * A camera that eases toward a goal held over the ground, as the on foot camera does: its goal
 * jumps from one side of the ridge to the other (the player turned around on the crest), and the
 * camera eases across. Returns the lowest height the camera reached over the ground.
 */
function lowestOverGround(floored: boolean): number {
  let x = -7;
  let y = ridge(x) + GOAL_CLEARANCE;
  const goalX = 7;
  const goalY = ridge(goalX) + GOAL_CLEARANCE;
  let lowest = Infinity;
  for (let frame = 0; frame < 180; frame += 1) {
    x = damp(x, goalX, DAMPING, FRAME);
    y = damp(y, goalY, DAMPING, FRAME);
    if (floored) y = cameraOverGround(y, ridge(x));
    lowest = Math.min(lowest, y - ridge(x));
  }
  return lowest;
}

describe('the floor of an eased camera', () => {
  it('lets an eased camera sink into a crest without it', () => {
    expect(lowestOverGround(false)).toBeLessThan(-1);
  });

  it('keeps the eased camera over the ground with it', () => {
    expect(lowestOverGround(true)).toBeGreaterThanOrEqual(EASED_CAMERA_FLOOR_METERS - 1e-9);
  });

  it('leaves a camera that is high enough where it is', () => {
    expect(cameraOverGround(5, 2)).toBe(5);
    expect(cameraOverGround(2.1, 2)).toBeCloseTo(2 + EASED_CAMERA_FLOOR_METERS);
    expect(cameraOverGround(2.1, 2, 1.5)).toBe(3.5);
  });
});
