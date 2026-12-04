import { describe, expect, it } from 'vitest';

import {
  CRASH_COOLDOWN_SECONDS,
  CRASH_FULL_SPEED,
  CRASH_MIN_SPEED,
  CameraShake,
  CrashDebounce,
  JOLT_ANGULAR_SPEED,
  SCRAPE_MIN_SPEED,
  crashSeverity,
  impactSpeed,
  isGroundContact,
  joltSpin,
  scrapeKeep,
  slideSpeed,
} from './crash.ts';

const INTO_WALL = { x: 0, y: 0, z: 1 };

describe('impactSpeed', () => {
  it('is the speed lost into the obstacle', () => {
    expect(impactSpeed({ x: 0, y: 0, z: 14 }, { x: 0, y: 0, z: -1 }, INTO_WALL)).toBe(14);
    expect(impactSpeed({ x: 0, y: 0, z: 14 }, { x: 0, y: 0, z: 4 }, INTO_WALL)).toBe(10);
  });

  it('ignores the speed along the wall and a vehicle that moves away', () => {
    expect(impactSpeed({ x: 9, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, INTO_WALL)).toBe(0);
    expect(impactSpeed({ x: 0, y: 0, z: -5 }, { x: 0, y: 0, z: -8 }, INTO_WALL)).toBe(0);
  });

  it('tells the ground from an obstacle', () => {
    expect(isGroundContact({ x: 0, y: -1, z: 0 })).toBe(true);
    expect(isGroundContact({ x: 0.2, y: -0.9, z: 0 })).toBe(true);
    expect(isGroundContact(INTO_WALL)).toBe(false);
  });
});

describe('crashSeverity', () => {
  it('grows with the speed from a nudge to a full crash', () => {
    expect(crashSeverity(CRASH_MIN_SPEED - 0.1)).toBe(0);
    const low = crashSeverity(4);
    const high = crashSeverity(12);
    expect(low).toBeGreaterThan(0);
    expect(high).toBeGreaterThan(low);
    expect(crashSeverity(CRASH_FULL_SPEED)).toBe(1);
    expect(crashSeverity(40)).toBe(1);
  });
});

describe('scrape', () => {
  it('slows a vehicle that slides along a wall, and only then', () => {
    expect(slideSpeed({ x: 6, y: 0, z: 0.5 }, INTO_WALL)).toBeCloseTo(6, 5);
    expect(scrapeKeep(6, 1 / 60)).toBeLessThan(1);
    expect(scrapeKeep(6, 1 / 60)).toBeGreaterThan(0.95);
    expect(scrapeKeep(SCRAPE_MIN_SPEED - 0.1, 1 / 60)).toBe(1);
  });
});

describe('joltSpin', () => {
  it('dips the nose into a tree hit head on', () => {
    // Driving along +Z into the obstacle: the spin about +X tips the top toward +Z.
    const spin = joltSpin(INTO_WALL, 1);
    expect(spin.x).toBeCloseTo(JOLT_ANGULAR_SPEED, 5);
    expect(spin.z).toBeCloseTo(0, 5);
    expect(joltSpin(INTO_WALL, 0)).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('CameraShake', () => {
  it('rises with a crash and settles by itself', () => {
    const shake = new CameraShake();
    const out = { x: 0, y: 0, z: 0 };
    shake.sample(1 / 60, out);
    expect(out).toEqual({ x: 0, y: 0, z: 0 });
    shake.hit(1);
    let largest = 0;
    for (let frame = 0; frame < 10; frame += 1) {
      shake.sample(1 / 60, out);
      largest = Math.max(largest, Math.hypot(out.x, out.y, out.z));
    }
    expect(largest).toBeGreaterThan(0.05);
    for (let frame = 0; frame < 240; frame += 1) shake.sample(1 / 60, out);
    expect(shake.level).toBe(0);
    expect(Math.hypot(out.x, out.y, out.z)).toBe(0);
  });

  it('shakes harder for a harder crash', () => {
    const soft = new CameraShake();
    const hard = new CameraShake();
    soft.hit(0.2);
    hard.hit(0.9);
    expect(hard.level).toBeGreaterThan(soft.level);
  });
});

describe('CrashDebounce', () => {
  it('counts one hit once, and a later or much harder one again', () => {
    const debounce = new CrashDebounce();
    expect(debounce.accept(0.5, 0)).toBe(true);
    expect(debounce.accept(0.5, 0.05)).toBe(false);
    expect(debounce.accept(0.9, 0.1)).toBe(true);
    expect(debounce.accept(0.4, 0.1 + CRASH_COOLDOWN_SECONDS)).toBe(true);
    expect(debounce.accept(0, 5)).toBe(false);
  });
});
