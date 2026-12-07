import { describe, expect, it } from 'vitest';

import {
  BED_DEPTH,
  DRAG_SHARE,
  dragPoint,
  ease,
  mix,
  ropePoints,
  STROKE_SECONDS,
  strokeTime,
  type Point3,
} from './line-path.ts';

const point = (): Point3 => ({ x: 0, y: 0, z: 0 });
const HAND: Point3 = { x: 0, y: 1.4, z: 0 };
const LANDING: Point3 = { x: 0, y: -0.5, z: 10 };
const WATER = -0.5;

describe('the path of the magnet', () => {
  it('eases and mixes', () => {
    expect(ease(-1)).toBe(0);
    expect(ease(0.5)).toBeCloseTo(0.5, 9);
    expect(ease(2)).toBe(1);
    expect(mix(point(), HAND, LANDING, 0.5)).toMatchObject({ x: 0, z: 5 });
    expect(mix(point(), HAND, LANDING, 0.5).y).toBeCloseTo(0.45, 9);
  });

  it('drags along the bottom toward the shore, slowing, never past its share of the way', () => {
    const shore: Point3 = { x: 0, y: WATER, z: 1 };
    const start = dragPoint(point(), LANDING, shore, WATER, 0);
    expect(start.z).toBe(LANDING.z);
    expect(start.y).toBeCloseTo(WATER - BED_DEPTH, 9);
    const later = dragPoint(point(), LANDING, shore, WATER, 5);
    const much = dragPoint(point(), LANDING, shore, WATER, 500);
    expect(later.z).toBeLessThan(LANDING.z);
    expect(much.z).toBeLessThan(later.z);
    expect(much.z).toBeGreaterThanOrEqual(LANDING.z + (shore.z - LANDING.z) * DRAG_SHARE - 1e-9);
    expect(much.y).toBeGreaterThan(start.y);
  });

  it('drags along the bed where the magnet landed, deep or shallow', () => {
    const shore: Point3 = { x: 0, y: WATER, z: 1 };
    expect(dragPoint(point(), LANDING, shore, WATER, 0, 4).y).toBeCloseTo(WATER - 4, 9);
    expect(dragPoint(point(), LANDING, shore, WATER, 0, 0.8).y).toBeCloseTo(WATER - 0.8, 9);
  });
});

describe('the rope', () => {
  it('runs straight from the hand to the magnet when taut', () => {
    const out = new Float32Array(9 * 3);
    expect(ropePoints(HAND, LANDING, 0, out, 8)).toBe(9);
    expect([out[0], out[1], out[2]]).toEqual([HAND.x, expect.closeTo(HAND.y, 5), HAND.z]);
    expect(out[8 * 3 + 2]).toBeCloseTo(LANDING.z, 5);
    expect(out[4 * 3 + 1]).toBeCloseTo((HAND.y + LANDING.y) / 2, 5);
  });

  it('sags in the middle when slack', () => {
    const taut = new Float32Array(9 * 3);
    const slack = new Float32Array(9 * 3);
    ropePoints(HAND, LANDING, 0, taut, 8);
    ropePoints(HAND, LANDING, 1, slack, 8);
    expect(slack[4 * 3 + 1] ?? 0).toBeLessThan((taut[4 * 3 + 1] ?? 0) - 1);
    expect(slack[1]).toBeCloseTo(taut[1] ?? 0, 5);
  });

  it('writes no more points than fit', () => {
    expect(ropePoints(HAND, LANDING, 0, new Float32Array(3 * 3), 8)).toBe(3);
    expect(ropePoints(HAND, LANDING, 0, new Float32Array(3), 8)).toBe(0);
  });
});

describe('the line comes in hand over hand', () => {
  it('surges with each pull and nearly rests between, at the clock pace over whole strokes', () => {
    expect(strokeTime(0)).toBe(0);
    for (let strokes = 1; strokes <= 6; strokes += 1) {
      expect(strokeTime(strokes * STROKE_SECONDS)).toBeCloseTo(strokes * STROKE_SECONDS, 6);
    }
    let last = 0;
    let slowest = Number.POSITIVE_INFINITY;
    let fastest = 0;
    const dt = 1 / 120;
    for (let t = dt; t < 3; t += dt) {
      const now = strokeTime(t);
      const rate = (now - last) / dt;
      expect(rate).toBeGreaterThan(0);
      slowest = Math.min(slowest, rate);
      fastest = Math.max(fastest, rate);
      last = now;
    }
    // Between pulls the line still creeps; mid pull it runs well over the average.
    expect(slowest).toBeLessThan(0.4);
    expect(fastest).toBeGreaterThan(1.5);
    expect(strokeTime(Number.NaN)).toBe(0);
  });
});
