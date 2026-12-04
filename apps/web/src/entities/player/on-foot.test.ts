import { describe, expect, it } from 'vitest';

import { WALK_ACCELERATION, WALK_DECELERATION, WALK_SPEED, approachVelocity } from './on-foot.ts';

describe('on foot speed changes', () => {
  it('sets off over a fraction of a second instead of at once', () => {
    let velocity = { x: 0, z: 0 };
    const target = { x: 0, z: WALK_SPEED };
    velocity = approachVelocity(velocity, target, 1 / 60);
    expect(velocity.z).toBeCloseTo(WALK_ACCELERATION / 60, 10);
    let seconds = 1 / 60;
    while (velocity.z < WALK_SPEED) {
      velocity = approachVelocity(velocity, target, 1 / 60);
      seconds += 1 / 60;
    }
    expect(velocity).toEqual(target);
    expect(seconds).toBeGreaterThan(0.08);
    expect(seconds).toBeLessThan(0.2);
  });

  it('stops a little faster than it sets off', () => {
    const velocity = approachVelocity({ x: WALK_SPEED, z: 0 }, { x: 0, z: 0 }, 1 / 60);
    expect(velocity.x).toBeCloseTo(WALK_SPEED - WALK_DECELERATION / 60, 10);
    expect(WALK_DECELERATION).toBeGreaterThan(WALK_ACCELERATION);
  });

  it('reaches the target exactly once it is within one step', () => {
    expect(approachVelocity({ x: 1, z: 1 }, { x: 1.05, z: 1 }, 1 / 60)).toEqual({ x: 1.05, z: 1 });
    expect(approachVelocity({ x: 0, z: 0 }, { x: 0, z: 0 }, 1 / 60)).toEqual({ x: 0, z: 0 });
  });

  it('never moves backward in time', () => {
    expect(approachVelocity({ x: 0, z: 0 }, { x: 3, z: 0 }, -1)).toEqual({ x: 0, z: 0 });
  });
});
