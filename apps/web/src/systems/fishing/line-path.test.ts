import { describe, expect, it } from 'vitest';

import {
  BED_DEPTH,
  DRAG_SHARE,
  arcHeight,
  dragPoint,
  ease,
  flightPoint,
  mix,
  ropePoints,
  sinkPoint,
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

  it('flies an arc from the hand to the landing point, highest in the middle', () => {
    expect(flightPoint(point(), HAND, LANDING, 0)).toEqual(HAND);
    expect(flightPoint(point(), HAND, LANDING, 1)).toEqual(LANDING);
    const middle = flightPoint(point(), HAND, LANDING, 0.5);
    expect(middle.y).toBeCloseTo((HAND.y + LANDING.y) / 2 + arcHeight(10), 9);
    expect(arcHeight(20)).toBeGreaterThan(arcHeight(5));
  });

  it('sinks from the surface to the bed', () => {
    expect(sinkPoint(point(), LANDING, WATER, 0).y).toBe(WATER);
    expect(sinkPoint(point(), LANDING, WATER, 1).y).toBeCloseTo(WATER - BED_DEPTH, 9);
    expect(sinkPoint(point(), LANDING, WATER, 0.5).z).toBe(LANDING.z);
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
