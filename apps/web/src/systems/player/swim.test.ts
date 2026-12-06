import { describe, expect, it } from 'vitest';

import { STEP_METERS } from '../locations/location-data.ts';
import { forwardOf } from '../world-layout.ts';
import {
  CLIMB_AUTHORED_BACK,
  CLIMB_AUTHORED_RISE,
  CLIMB_GRAB_SHARE,
  CLIMB_MAX_ABOVE_WATER,
  CLIMB_REACH_METERS,
  CLIMB_PUSH_SECONDS,
  CLIMB_ROOT_KEYS,
  CLIMB_SECONDS,
  canClimb,
  climbBody,
  climbOrigin,
  climbRoot,
  nextClimbPush,
  steepestRise,
  type Climb,
  type EdgeFacts,
  WALK_MAX_SLOPE,
} from './swim.ts';
import { SWIM_WATERLINE_METERS } from './water-state.ts';

const LEVEL = -0.5;
/** A swimmer afloat, its feet at the float line. */
const FEET = LEVEL - SWIM_WATERLINE_METERS;

function dock(top = LEVEL + 0.45, more: Partial<EdgeFacts> = {}): EdgeFacts {
  return {
    level: LEVEL,
    feet: FEET,
    top: { y: top, flatness: 1 },
    near: undefined,
    steepest: undefined,
    headroom: true,
    ...more,
  };
}

describe('the climb out clip', () => {
  it('lasts the 72 frames of the clip and rises as the script keys it', () => {
    expect(CLIMB_SECONDS).toBeCloseTo(2.4, 9);
    expect(climbRoot(0)).toEqual({ forward: 0, up: 0 });
    expect(climbRoot(1)).toEqual({ forward: CLIMB_AUTHORED_BACK, up: CLIMB_AUTHORED_RISE });
    for (const [t, forward, up] of CLIMB_ROOT_KEYS) {
      expect(climbRoot(t).forward).toBeCloseTo(forward, 9);
      expect(climbRoot(t).up).toBeCloseTo(up, 9);
    }
  });

  it('never moves back down or back out on its way up', () => {
    let last = climbRoot(0);
    for (let share = 0.01; share <= 1; share += 0.01) {
      const now = climbRoot(share);
      expect(now.up).toBeGreaterThanOrEqual(last.up - 1e-9);
      expect(now.forward).toBeGreaterThanOrEqual(last.forward - 1e-9);
      last = now;
    }
  });

  it('starts where the swimmer treads and ends standing on the edge', () => {
    const heading = 0.7;
    const ahead = forwardOf(heading);
    const climb: Climb = {
      from: { x: 3, y: FEET, z: 4 },
      to: { x: 3 + ahead.x * 0.9, y: LEVEL + 0.45, z: 4 + ahead.z * 0.9 },
      heading,
    };
    expect(climbBody(climb, 0)).toEqual(climb.from);
    const end = climbBody(climb, 1);
    expect(end.x).toBeCloseTo(climb.to.x, 9);
    expect(end.y).toBeCloseTo(climb.to.y, 9);
    expect(end.z).toBeCloseTo(climb.to.z, 9);
    // The origin carries the clip's own root motion back out: up and back at the start...
    const start = climbOrigin(climb, 0);
    expect(start.y).toBeCloseTo(FEET + CLIMB_AUTHORED_RISE, 9);
    expect(start.x).toBeCloseTo(3 + ahead.x * CLIMB_AUTHORED_BACK, 9);
    // ...and stands on the edge at the end, where the walk takes over.
    const done = climbOrigin(climb, 1);
    expect(done.x).toBeCloseTo(climb.to.x, 9);
    expect(done.y).toBeCloseTo(climb.to.y, 9);
    expect(done.z).toBeCloseTo(climb.to.z, 9);
  });

  it('puts the body exactly where the clip plays it for an edge as high as authored', () => {
    const climb: Climb = {
      from: { x: 0, y: FEET, z: 0 },
      to: { x: 0, y: FEET + CLIMB_AUTHORED_RISE, z: CLIMB_AUTHORED_BACK },
      heading: 0,
    };
    for (const share of [0.2, 0.5, 0.8]) {
      // Origin plus the clip's root (back and down from its end) is the body.
      const origin = climbOrigin(climb, share);
      const { forward, up } = climbRoot(share);
      expect(origin.y - CLIMB_AUTHORED_RISE + up).toBeCloseTo(climbBody(climb, share).y, 9);
      expect(origin.z - CLIMB_AUTHORED_BACK + forward).toBeCloseTo(climbBody(climb, share).z, 9);
      // Here the origin stays put: the clip alone lifts the body.
      expect(origin.y).toBeCloseTo(climb.to.y, 9);
    }
  });
});

describe('climbing a higher edge (bug 58)', () => {
  it('lunges to the edge, then keeps the hands on the real top however high it is', () => {
    for (const above of [0.3, 0.45, 0.8, 1.2, 1.35]) {
      const climb: Climb = {
        from: { x: 0, y: FEET, z: 0 },
        to: { x: 0, y: LEVEL + above, z: 1.1 },
        heading: 0,
      };
      // Treading where it swam at the start, standing on the top at the end.
      const start = climbBody(climb, 0);
      expect(start.y).toBeCloseTo(FEET, 9);
      expect(start.z).toBeCloseTo(0, 9);
      const end = climbBody(climb, 1);
      expect(end.y).toBeCloseTo(climb.to.y, 9);
      expect(end.z).toBeCloseTo(climb.to.z, 9);
      // From the grab on, the clip's end place (where its hands are keyed) is the real top.
      for (const share of [CLIMB_GRAB_SHARE, 0.3, 0.6, 0.9]) {
        const origin = climbOrigin(climb, share);
        expect(origin.y, `${above} m at ${share}`).toBeCloseTo(climb.to.y, 9);
        expect(origin.z).toBeCloseTo(climb.to.z, 9);
      }
      // The body never drops back down once the hands are on the edge.
      let last = climbBody(climb, CLIMB_GRAB_SHARE).y;
      for (let share = CLIMB_GRAB_SHARE; share <= 1; share += 0.02) {
        const now = climbBody(climb, share).y;
        expect(now).toBeGreaterThanOrEqual(last - 1e-9);
        last = now;
      }
    }
  });

  it('reaches ledges up to 1.35 m over the water, over a lip up to 1.8 m away', () => {
    expect(CLIMB_MAX_ABOVE_WATER).toBeCloseTo(1.35, 9);
    expect(CLIMB_REACH_METERS).toBeCloseTo(1.8, 9);
    // The highest cut ledge of Quarry Lake.
    expect(canClimb(dock(LEVEL + 1.34))).toBe(true);
    expect(canClimb(dock(LEVEL + 1.4))).toBe(false);
  });

  it('climbs a bank too steep to walk, and walks up one the walk can climb', () => {
    // A band of 60 degrees somewhere in the bank: climb out over it.
    const steep = Math.tan((60 * Math.PI) / 180);
    expect(canClimb(dock(LEVEL + 0.4, { near: LEVEL - 0.8, steepest: steep }))).toBe(true);
    // No band steeper than 40 degrees: stand up and walk out.
    const walkable = Math.tan((40 * Math.PI) / 180);
    expect(canClimb(dock(LEVEL + 0.4, { near: LEVEL - 0.8, steepest: walkable }))).toBe(false);
    expect(Math.atan(WALK_MAX_SLOPE)).toBeCloseTo((50 * Math.PI) / 180, 9);
  });

  it('finds the steepest band of a bank, not its average (bug 58, Quarry Lake)', () => {
    // A quarry bank: a 63 degree band low down, then a gentle crest. From the first height to the
    // last it averages only 47 degrees, which the walk would take for a way out.
    const bank = [-1.25, -1.05, -0.84, -0.63, -0.5, -0.47, -0.37].map((y, index) => ({
      along: 0.42 + index * 0.1,
      y,
    }));
    const steepest = steepestRise(bank) ?? 0;
    expect(steepest).toBeGreaterThan(WALK_MAX_SLOPE);
    expect(steepest).toBeCloseTo((-0.63 + 1.25) / 0.3, 6);
    // A gentle bank of 30 degrees everywhere.
    const gentle = Array.from({ length: 12 }, (_, index) => ({
      along: index * 0.1,
      y: index * 0.1 * Math.tan(Math.PI / 6),
    }));
    expect(steepestRise(gentle)).toBeCloseTo(Math.tan(Math.PI / 6), 6);
    // A dock over deep water: the bed, then the deck.
    expect(
      steepestRise([
        { along: 0.4, y: -3 },
        { along: 0.5, y: 0.4 },
      ]),
    ).toBeGreaterThan(10);
    // A drop never counts, and one height is no profile.
    expect(
      steepestRise([
        { along: 0, y: 0 },
        { along: 0.5, y: -1 },
      ]),
    ).toBe(0);
    expect(steepestRise([{ along: 0, y: 0 }])).toBeUndefined();
  });
});

describe('which edge can be climbed', () => {
  it('climbs onto a dock or a quay wall within reach over deep water', () => {
    expect(canClimb(dock())).toBe(true);
    expect(canClimb(dock(LEVEL + CLIMB_MAX_ABOVE_WATER))).toBe(true);
    // The wall itself right in front of the swimmer.
    expect(canClimb(dock(LEVEL + 0.6, { near: LEVEL + 0.6 }))).toBe(true);
  });

  it('never climbs a wall too high, a top under water, or a slope', () => {
    expect(canClimb(dock(LEVEL + CLIMB_MAX_ABOVE_WATER + 0.05))).toBe(false);
    expect(canClimb(dock(LEVEL - 0.1))).toBe(false);
    expect(canClimb({ ...dock(), top: { y: LEVEL + 0.4, flatness: 0.6 } })).toBe(false);
    expect(canClimb({ ...dock(), top: undefined })).toBe(false);
  });

  it('never climbs where a standing player does not fit (under a deck, a beam)', () => {
    expect(canClimb(dock(LEVEL + 0.45, { headroom: false }))).toBe(false);
  });

  it('walks out up a bank instead of climbing it', () => {
    // Shallow ground in front: the swimmer stands up and walks.
    expect(canClimb(dock(LEVEL + 0.2, { near: LEVEL - 0.3 }))).toBe(false);
    // Feet already near the top: a step, not a climb.
    expect(canClimb(dock(LEVEL + 0.2, { feet: LEVEL + 0.2 - STEP_METERS }))).toBe(false);
  });
});

describe('pushing toward an edge', () => {
  it('climbs after a short push toward it, and forgets a push that turned away', () => {
    let push = 0;
    for (let step = 0; step < 20; step += 1) push = nextClimbPush(push, 0.3, 0, 1 / 60);
    expect(push).toBeGreaterThanOrEqual(CLIMB_PUSH_SECONDS);
    expect(nextClimbPush(push, Math.PI / 2, 0, 1 / 60)).toBe(0);
    expect(nextClimbPush(push, undefined, 0, 1 / 60)).toBe(0);
    // Across the wrap of the angle.
    expect(nextClimbPush(0, Math.PI - 0.1, -Math.PI + 0.1, 0.1)).toBeCloseTo(0.1, 9);
  });
});
