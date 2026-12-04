import { describe, expect, it } from 'vitest';

import { JOG_BLEND_FROM_SPEED, JOG_BLEND_TO_SPEED } from '../../systems/player/player-clips.ts';
import { WALK_SPEED, approachVelocity, walkVelocity } from './on-foot.ts';
import {
  RUN_ACCELERATION,
  RUN_DECELERATION,
  RUN_SPEED,
  isMoving,
  nextPace,
  targetPace,
} from './pace.ts';

const STEP = 1 / 60;
const AHEAD = { x: 0, y: 1 };
const STILL = { x: 0, y: 0 };

/** Steps the pace and the velocity as the on foot rig does, for `seconds`. */
function simulate(
  start: { pace: number; speed: number },
  axes: { x: number; y: number },
  runHeld: boolean,
  seconds: number,
): { pace: number; speed: number; speeds: number[] } {
  let pace = start.pace;
  let velocity = { x: 0, z: start.speed };
  const speeds: number[] = [];
  for (let t = 0; t < seconds - 1e-9; t += STEP) {
    pace = nextPace(pace, axes, runHeld, STEP);
    velocity = approachVelocity(velocity, walkVelocity(axes, 0, pace), STEP);
    speeds.push(Math.hypot(velocity.x, velocity.z));
  }
  return { pace, speed: Math.hypot(velocity.x, velocity.z), speeds };
}

describe('walk and run paces', () => {
  it('walks at a natural walking speed and runs at an easy jog', () => {
    expect(WALK_SPEED).toBeGreaterThanOrEqual(1.4);
    expect(WALK_SPEED).toBeLessThanOrEqual(1.6);
    expect(RUN_SPEED).toBeGreaterThanOrEqual(3.4);
    expect(RUN_SPEED).toBeLessThanOrEqual(4);
  });

  it('runs only while run is held and the player moves: run alone does nothing', () => {
    expect(targetPace(AHEAD, false)).toBe(WALK_SPEED);
    expect(targetPace(AHEAD, true)).toBe(RUN_SPEED);
    expect(targetPace(STILL, true)).toBe(WALK_SPEED);
    expect(targetPace({ x: -0.4, y: 0 }, true)).toBe(RUN_SPEED);
    expect(isMoving(STILL)).toBe(false);
    expect(isMoving({ x: 0, y: -1 })).toBe(true);
  });

  it('eases the pace up and down by its own rates, never past the walk or the run', () => {
    expect(nextPace(WALK_SPEED, AHEAD, true, 0.1)).toBeCloseTo(
      WALK_SPEED + RUN_ACCELERATION * 0.1,
      10,
    );
    expect(nextPace(RUN_SPEED, AHEAD, false, 0.1)).toBeCloseTo(
      RUN_SPEED - RUN_DECELERATION * 0.1,
      10,
    );
    expect(nextPace(RUN_SPEED - 0.01, AHEAD, true, 1)).toBe(RUN_SPEED);
    expect(nextPace(WALK_SPEED + 0.01, AHEAD, false, 1)).toBe(WALK_SPEED);
    expect(nextPace(WALK_SPEED, AHEAD, true, -1)).toBe(WALK_SPEED);
    expect(nextPace(Number.NaN, AHEAD, false, STEP)).toBe(WALK_SPEED);
    expect(nextPace(0, AHEAD, false, STEP)).toBe(WALK_SPEED);
    expect(nextPace(10, AHEAD, true, STEP)).toBe(RUN_SPEED);
  });

  it('walks at the walk speed with the movement keys alone', () => {
    const walk = simulate({ pace: WALK_SPEED, speed: 0 }, AHEAD, false, 1);
    expect(walk.speed).toBeCloseTo(WALK_SPEED, 10);
    expect(Math.max(...walk.speeds)).toBeLessThanOrEqual(WALK_SPEED + 1e-9);
  });

  it('sets off into a run through the walk, over about half a second', () => {
    const run = simulate({ pace: WALK_SPEED, speed: 0 }, AHEAD, true, 1.5);
    expect(run.speed).toBeCloseTo(RUN_SPEED, 10);
    const reached = run.speeds.findIndex((speed) => speed >= RUN_SPEED - 1e-9) * STEP;
    expect(reached).toBeGreaterThan(0.4);
    expect(reached).toBeLessThan(0.7);
    // The speed only rises, and crosses the walk to jog blend over several frames: no pop.
    for (let i = 1; i < run.speeds.length; i += 1) {
      expect(run.speeds[i]).toBeGreaterThanOrEqual((run.speeds[i - 1] ?? 0) - 1e-9);
    }
    const inBlend = run.speeds.filter(
      (speed) => speed > JOG_BLEND_FROM_SPEED && speed < JOG_BLEND_TO_SPEED,
    ).length;
    expect(inBlend * STEP).toBeGreaterThan(0.15);
  });

  it('slows back to a walk smoothly when run is released, and keeps walking', () => {
    const back = simulate({ pace: RUN_SPEED, speed: RUN_SPEED }, AHEAD, false, 1);
    expect(back.speed).toBeCloseTo(WALK_SPEED, 10);
    const settled = back.speeds.findIndex((speed) => speed <= WALK_SPEED + 1e-9) * STEP;
    expect(settled).toBeGreaterThan(0.3);
    expect(settled).toBeLessThan(0.5);
    for (let i = 1; i < back.speeds.length; i += 1) {
      expect(back.speeds[i]).toBeLessThanOrEqual((back.speeds[i - 1] ?? Infinity) + 1e-9);
    }
  });

  it('stops from a run within a quarter of a second, and sets off again at a walk', () => {
    const stop = simulate({ pace: RUN_SPEED, speed: RUN_SPEED }, STILL, true, 0.25);
    expect(stop.speed).toBe(0);
    // Holding run while standing lets the pace fall back to the walk.
    const rest = simulate({ pace: stop.pace, speed: 0 }, STILL, true, 1);
    expect(rest.pace).toBe(WALK_SPEED);
  });

  it('scales the pace with a stick pushed part way', () => {
    const half = simulate({ pace: RUN_SPEED, speed: 0 }, { x: 0, y: 0.5 }, true, 1);
    expect(half.speed).toBeCloseTo(RUN_SPEED / 2, 10);
  });
});
