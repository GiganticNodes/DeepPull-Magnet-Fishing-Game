import { describe, expect, it } from 'vitest';

import {
  FOLLOW_SECONDS,
  GRAVITY,
  NOMINAL_RELEASE_HEIGHT,
  SINK_SPEED,
  backAngle,
  backSwingSeconds,
  ballisticPoint,
  entrySpeed,
  flightSeconds,
  followAngle,
  followSwing,
  launchAngle,
  releaseAngle,
  releaseSeconds,
  releaseSpeed,
  restingSwing,
  sinkDepth,
  throwStrength,
  throwSwing,
  windUpSwing,
  ThrowSwing,
} from './throw-motion.ts';

const point = () => ({ x: 0, y: 0, z: 0 });

describe('the strength and timing of a throw follow its distance', () => {
  it('lobs short casts and swings fully for long ones', () => {
    expect(throwStrength(1)).toBe(0);
    expect(throwStrength(3)).toBe(0);
    expect(throwStrength(48)).toBe(1);
    expect(throwStrength(9)).toBeGreaterThan(0);
    expect(throwStrength(20)).toBeGreaterThan(throwStrength(9));
    expect(throwStrength(Number.NaN)).toBe(0);
    // A lob goes higher than a full swing.
    expect(launchAngle(0)).toBeGreaterThan(launchAngle(1));
  });

  it('lets go a little over half a second after the button, later for a full swing', () => {
    expect(releaseSeconds(3)).toBeGreaterThan(0.5);
    expect(releaseSeconds(3)).toBeLessThan(0.65);
    expect(releaseSeconds(48)).toBeGreaterThan(releaseSeconds(3));
    expect(releaseSeconds(48)).toBeLessThan(0.75);
  });

  it('flies as long as real gravity takes to come down on the landing point', () => {
    for (const distance of [3, 9, 15, 48]) {
      const flight = flightSeconds(distance);
      const angle = launchAngle(throwStrength(distance));
      const speed = distance / (Math.cos(angle) * flight);
      // Launched at that speed and angle from the nominal height, it is back at the water then.
      const height =
        NOMINAL_RELEASE_HEIGHT + speed * Math.sin(angle) * flight - 0.5 * GRAVITY * flight * flight;
      expect(height).toBeCloseTo(0, 6);
    }
    expect(flightSeconds(3)).toBeGreaterThan(0.8);
    expect(flightSeconds(3)).toBeLessThan(1.2);
    expect(flightSeconds(48)).toBeGreaterThan(flightSeconds(9));
    expect(flightSeconds(48)).toBeLessThan(3.2);
  });
});

describe('the magnet flies a ballistic arc', () => {
  const from = { x: 0, y: 1.6, z: 0 };
  const to = { x: 0, y: 0, z: 9 };
  const flight = flightSeconds(9);

  it('starts in the hand and lands on the landing point', () => {
    expect(ballisticPoint(point(), from, to, flight, 0)).toEqual(from);
    const end = ballisticPoint(point(), from, to, flight, flight);
    expect(end.x).toBeCloseTo(to.x, 9);
    expect(end.y).toBeCloseTo(to.y, 9);
    expect(end.z).toBeCloseTo(to.z, 9);
    // Past the end it stays at the landing point.
    expect(ballisticPoint(point(), from, to, flight, flight + 5).z).toBeCloseTo(to.z, 9);
  });

  it('moves at a steady speed over the ground and accelerates down at g', () => {
    const step = 0.05;
    const heights: number[] = [];
    const across: number[] = [];
    for (let t = 0; t <= flight; t += step) {
      const at = ballisticPoint(point(), from, to, flight, t);
      heights.push(at.y);
      across.push(at.z);
    }
    for (let index = 2; index < heights.length; index += 1) {
      const second =
        ((heights[index] ?? 0) - 2 * (heights[index - 1] ?? 0) + (heights[index - 2] ?? 0)) /
        (step * step);
      expect(second).toBeCloseTo(-GRAVITY, 4);
      expect((across[index] ?? 0) - (across[index - 1] ?? 0)).toBeCloseTo(
        (across[1] ?? 0) - (across[0] ?? 0),
        6,
      );
    }
  });

  it('peaks before the middle when it is let go above the water, never with a linear tween', () => {
    let top = -Infinity;
    let topAt = 0;
    for (let t = 0; t <= flight; t += 0.01) {
      const y = ballisticPoint(point(), from, to, flight, t).y;
      if (y > top) {
        top = y;
        topAt = t;
      }
    }
    expect(topAt).toBeLessThan(flight / 2);
    expect(top).toBeGreaterThan(from.y + 1);
  });
});

describe('the magnet sinks against the water drag', () => {
  it('plunges at its entry speed, then sinks steadily slower than free fall, and rests on the bed', () => {
    const entry = entrySpeed(1.6, flightSeconds(9));
    expect(entry).toBeGreaterThan(5);
    expect(sinkDepth(0, entry, 3)).toBe(0);
    // The first instant goes at the entry speed.
    expect(sinkDepth(0.001, entry, 3) / 0.001).toBeCloseTo(entry, 0);
    // Later the steady sinking speed, far below free fall.
    const late = (sinkDepth(1.01, entry, 10) - sinkDepth(1, entry, 10)) / 0.01;
    expect(late).toBeCloseTo(SINK_SPEED, 2);
    expect(sinkDepth(1, entry, 10)).toBeLessThan(0.5 * GRAVITY * 1);
    expect(sinkDepth(30, entry, 3)).toBe(3);
  });
});

describe('the figure winds up, throws, and follows through', () => {
  it('starts the wind-up from the ready pose and swings back first, wider with power', () => {
    const swing = restingSwing();
    windUpSwing(swing, 0, 0, false);
    expect(swing.weight).toBe(0);
    expect(swing.arm).toBeCloseTo(0, 9);
    windUpSwing(swing, 0.2, 0.2, false);
    expect(swing.arm).toBeLessThan(0);
    const weak = Math.abs(windUpSwing(restingSwing(), 0.31, 0, false).arm);
    const strong = Math.abs(windUpSwing(restingSwing(), 0.31, 1, false).arm);
    expect(strong).toBeGreaterThan(weak * 2);
  });

  it('carries the throw on from wherever the wind-up left the arm', () => {
    const wound = windUpSwing(restingSwing(), 0.9, 0.8, false);
    const start = { ...wound };
    const first = throwSwing(restingSwing(), 0, 9, start);
    expect(first.arm).toBeCloseTo(wound.arm, 6);
    expect(first.twist).toBeCloseTo(wound.twist, 6);
    // A tap without a wind-up starts from the clip.
    const tap = throwSwing(restingSwing(), 0, 9, restingSwing());
    expect(tap.arm).toBeCloseTo(0, 9);
    expect(tap.weight).toBe(0);
  });

  it('comes to rest at the back of the swing, then swings forward to the release', () => {
    const start = restingSwing();
    const back = throwSwing(restingSwing(), backSwingSeconds(20), 20, start);
    expect(back.arm).toBeCloseTo(backAngle(20), 6);
    const release = throwSwing(restingSwing(), releaseSeconds(20), 20, start);
    expect(release.arm).toBeCloseTo(releaseAngle(20), 6);
    expect(release.armSpeed).toBeCloseTo(releaseSpeed(20), 6);
    expect(release.twist).toBeGreaterThan(0);
    expect(back.twist).toBeLessThan(0);
    // A full swing goes further back and further up than a lob.
    expect(backAngle(48)).toBeLessThan(backAngle(3));
    expect(releaseAngle(48)).toBeGreaterThan(releaseAngle(3));
  });

  it('follows through from the release without a jump and fades out', () => {
    const release = throwSwing(restingSwing(), releaseSeconds(12), 12, restingSwing());
    const follow = followSwing(restingSwing(), 0, 12);
    expect(follow.arm).toBeCloseTo(release.arm, 6);
    expect(follow.armSpeed).toBeCloseTo(release.armSpeed, 6);
    expect(follow.weight).toBe(1);
    const late = followSwing(restingSwing(), 0.5, 12);
    expect(late.arm).toBeGreaterThan(release.arm);
    expect(late.arm).toBeLessThanOrEqual(release.arm + followAngle(12) + 1e-9);
    expect(followSwing(restingSwing(), FOLLOW_SECONDS, 12).weight).toBe(0);
  });

  it('never yields a non-finite pose', () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      const swing = throwSwing(restingSwing(), value, value, restingSwing());
      for (const part of Object.values(swing)) expect(Number.isFinite(part)).toBe(true);
      const follow = followSwing(restingSwing(), value, value);
      for (const part of Object.values(follow)) expect(Number.isFinite(part)).toBe(true);
    }
  });
});

describe('the swing layer carries on from one motion to the next', () => {
  it('goes from the wind-up into the throw and the follow-through without a jump', () => {
    const layer = new ThrowSwing();
    let last = { ...layer.update({ kind: 'none' }, 1 / 60) };
    const step = (facts: Parameters<ThrowSwing['update']>[0]) => {
      const pose = layer.update(facts, 1 / 60);
      // The shown arm (its angle times the layer's weight) moves less than the release speed
      // allows in one frame.
      const shown = pose.arm * pose.weight;
      const before = last.arm * last.weight;
      expect(Math.abs(shown - before)).toBeLessThan(releaseSpeed(20) / 60 + 0.02);
      last = { ...pose };
    };
    for (let frame = 0; frame < 70; frame += 1) {
      step({ kind: 'windUp', held: frame / 60, power: Math.min(1, frame / 66) });
    }
    const release = releaseSeconds(20);
    for (let frame = 0; frame * (1 / 60) < release; frame += 1) {
      step({ kind: 'throw', id: 1, seconds: frame / 60, distance: 20 });
    }
    for (let frame = 0; frame < 60; frame += 1) {
      step({ kind: 'follow', id: 1, seconds: frame / 60, distance: 20 });
    }
    step({ kind: 'none' });
    expect(layer.pose.weight).toBe(0);
  });

  it('blends back to the clip when a wind-up ends without a throw', () => {
    const layer = new ThrowSwing();
    for (let frame = 0; frame < 30; frame += 1) {
      layer.update({ kind: 'windUp', held: frame / 60, power: 0.5 }, 1 / 60);
    }
    const wound = layer.pose.arm * layer.pose.weight;
    expect(Math.abs(wound)).toBeGreaterThan(0.05);
    const next = layer.update({ kind: 'none' }, 1 / 60);
    // Not dropped at once...
    expect(Math.abs(next.arm * next.weight - wound)).toBeLessThan(Math.abs(wound) * 0.2);
    for (let frame = 0; frame < 30; frame += 1) layer.update({ kind: 'none' }, 1 / 60);
    // ...but gone within the blend.
    expect(layer.pose.weight).toBe(0);
  });
});
