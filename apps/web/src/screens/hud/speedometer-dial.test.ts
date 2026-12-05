import { describe, expect, it } from 'vitest';

import { VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import {
  DIAL_END,
  DIAL_START,
  arcPath,
  dialMaxKmh,
  dialPoint,
  dialTicks,
  needleAngle,
  shownKmh,
  smoothSpeed,
} from './speedometer-dial.ts';

describe('speedometer dial', () => {
  it('scales the dial past each vehicle top speed, on a round number', () => {
    expect(dialMaxKmh(VEHICLE_SPECS[1].topSpeed)).toBe(140);
    expect(dialMaxKmh(VEHICLE_SPECS[3].topSpeed)).toBe(100);
    expect(dialMaxKmh(VEHICLE_SPECS[4].topSpeed)).toBe(100);
    // Before a vehicle is known, a short dial.
    expect(dialMaxKmh(0)).toBe(60);
    for (const spec of Object.values(VEHICLE_SPECS)) {
      const max = dialMaxKmh(spec.topSpeed);
      expect(max % 20).toBe(0);
      expect(max).toBeGreaterThan(spec.topSpeed * 3.6 * 1.1);
    }
  });

  it('turns the needle with the size of the speed, reverse the same way, clamped at the ends', () => {
    expect(needleAngle(0, 140)).toBe(DIAL_START);
    expect(needleAngle(70, 140)).toBeCloseTo(0);
    expect(needleAngle(140, 140)).toBe(DIAL_END);
    expect(needleAngle(400, 140)).toBe(DIAL_END);
    expect(needleAngle(-20, 140)).toBe(needleAngle(20, 140));
    expect(needleAngle(50, 0)).toBe(DIAL_START);
  });

  it('prints whole km/h, 0 while the vehicle only trembles, reverse without a sign', () => {
    expect(shownKmh(0)).toBe(0);
    expect(shownKmh(0.1)).toBe(0);
    expect(shownKmh(-0.1)).toBe(0);
    expect(shownKmh(10)).toBe(36);
    expect(shownKmh(30.56)).toBe(110);
    expect(shownKmh(-5)).toBe(18);
  });

  it('smooths the needle the same way at any frame rate, without overshoot', () => {
    // One second at 60 frames or at 20 frames lands in the same place.
    let fast = 0;
    for (let frame = 0; frame < 60; frame += 1) fast = smoothSpeed(fast, 100, 1 / 60);
    let slow = 0;
    for (let frame = 0; frame < 20; frame += 1) slow = smoothSpeed(slow, 100, 1 / 20);
    expect(fast).toBeCloseTo(slow, 6);
    expect(fast).toBeGreaterThan(99);
    expect(fast).toBeLessThanOrEqual(100);
    // A sixth of a second covers most of a step change, never all of it at once.
    const sixth = smoothSpeed(0, 100, 1 / 6);
    expect(sixth).toBeGreaterThan(50);
    expect(sixth).toBeLessThan(80);
    // A jitter of the measured speed moves the needle far less than the jitter.
    let needle = 60;
    let widest = 0;
    for (let frame = 0; frame < 120; frame += 1) {
      needle = smoothSpeed(needle, frame % 2 === 0 ? 62 : 58, 1 / 60);
      widest = Math.max(widest, Math.abs(needle - 60));
    }
    expect(widest).toBeLessThan(0.3);
    // The first frame starts on the speed.
    expect(smoothSpeed(Number.NaN, 42, 1 / 60)).toBe(42);
    expect(smoothSpeed(10, 20, 0)).toBe(10);
  });

  it('marks every 10 km/h, longer every 20, numbers that never crowd', () => {
    const ticks = dialTicks(140);
    expect(ticks).toHaveLength(15);
    expect(ticks.filter((tick) => tick.major)).toHaveLength(8);
    expect(ticks.flatMap((tick) => tick.label ?? [])).toEqual(['0', '40', '80', '120']);
    expect(dialTicks(100).flatMap((tick) => tick.label ?? [])).toEqual([
      '0',
      '20',
      '40',
      '60',
      '80',
    ]);
    expect(ticks[0]?.angle).toBe(DIAL_START);
    expect(ticks.at(-1)?.angle).toBe(DIAL_END);
  });

  it('draws points and arcs clockwise from straight up', () => {
    const up = dialPoint(50, 10, 0);
    expect(up.x).toBeCloseTo(50);
    expect(up.y).toBeCloseTo(40);
    const right = dialPoint(50, 10, 90);
    expect(right.x).toBeCloseTo(60);
    expect(right.y).toBeCloseTo(50);
    expect(arcPath(50, 10, -90, 90)).toBe('M 40 50 A 10 10 0 0 1 60 50');
    expect(arcPath(50, 10, DIAL_START, DIAL_END)).toContain(' 0 1 1 ');
  });
});
