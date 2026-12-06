import { describe, expect, it } from 'vitest';

import {
  CRASH_COOLDOWN_SECONDS,
  CRASH_FULL_SPEED,
  CRASH_MIN_SPEED,
  CameraKick,
  CameraShake,
  CrashDebounce,
  JOLT_ANGULAR_SPEED,
  KICK_MAX_METERS,
  KICK_METERS_PER_SPEED,
  SCRAPE_MIN_SPEED,
  TIRE_GRIP_FLOOR,
  TIRE_REGRIP_SECONDS,
  closingSpeed,
  crashSeverity,
  kickShape,
  impactSpeed,
  isGroundContact,
  joltSpin,
  scrapeKeep,
  slideSpeed,
  tireGripAfterCrash,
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

describe('closingSpeed', () => {
  it('finds the speed two bodies met at from the momentum they exchanged', () => {
    // A 1,100 kg car at 14 m/s into a standing 1,150 kg car: after the step the car does 5.6 m/s
    // and the other 7.8 m/s; before it, the other stood.
    const ratio = 1_100 / 1_150;
    const met = closingSpeed(
      { x: 0, y: 0, z: 14 },
      { x: 0, y: 0, z: 5.6 },
      { x: 0, y: 0, z: 7.8 },
      ratio,
      INTO_WALL,
    );
    expect(met).toBeCloseTo(14 - (7.8 + ratio * (5.6 - 14)), 6);
    expect(met).toBeGreaterThan(13.5);
  });

  it('is the approach speed against a body that never yields, and 0 apart', () => {
    const still = { x: 0, y: 0, z: 0 };
    expect(closingSpeed({ x: 0, y: 0, z: 9 }, { x: 0, y: 0, z: 0 }, still, 0, INTO_WALL)).toBe(9);
    expect(closingSpeed({ x: 0, y: 0, z: -3 }, { x: 0, y: 0, z: -3 }, still, 0, INTO_WALL)).toBe(0);
  });
});

describe('tireGripAfterCrash', () => {
  it('knocks the tires into a slide by the severity, then regrips smoothly', () => {
    expect(tireGripAfterCrash(0, 0)).toBe(1);
    expect(tireGripAfterCrash(1, 0)).toBeCloseTo(TIRE_GRIP_FLOOR, 6);
    const soft = tireGripAfterCrash(0.15, 0);
    expect(soft).toBeGreaterThan(TIRE_GRIP_FLOOR);
    expect(soft).toBeLessThan(1);
    let last = 0;
    for (let since = 0; since <= TIRE_REGRIP_SECONDS; since += 0.05) {
      const grip = tireGripAfterCrash(1, since);
      expect(grip).toBeGreaterThanOrEqual(last);
      last = grip;
    }
    expect(tireGripAfterCrash(1, TIRE_REGRIP_SECONDS)).toBe(1);
  });
});

describe('CameraKick', () => {
  function largestReach(kick: CameraKick, delta: number, seconds: number): number {
    const out = { x: 0, y: 0, z: 0 };
    let largest = 0;
    for (let time = 0; time < seconds; time += delta) {
      kick.sample(delta, out);
      largest = Math.max(largest, Math.hypot(out.x, out.z));
    }
    return largest;
  }

  it('lurches the camera on along the way, dips it, and settles', () => {
    const kick = new CameraKick();
    // Driving along +Z, the vehicle lost 8 m/s.
    kick.hit(0, -8);
    const out = { x: 0, y: 0, z: 0 };
    kick.sample(0.05, out);
    expect(out.z).toBeGreaterThan(0);
    expect(out.y).toBeLessThan(0);
    expect(Math.abs(out.x)).toBeLessThan(1e-9);
    for (let frame = 0; frame < 240; frame += 1) kick.sample(1 / 60, out);
    expect(kick.level).toBe(0);
    expect(out).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('reaches as far by the speed lost, at most the cap, at any frame rate', () => {
    const fast = new CameraKick();
    const slow = new CameraKick();
    fast.hit(0, -8);
    slow.hit(0, -8);
    const peak = 8 * KICK_METERS_PER_SPEED;
    expect(largestReach(fast, 1 / 240, 0.5)).toBeCloseTo(peak, 2);
    expect(largestReach(slow, 1 / 60, 0.5)).toBeGreaterThan(peak * 0.95);
    const hard = new CameraKick();
    hard.hit(40, 0);
    expect(largestReach(hard, 1 / 240, 0.5)).toBeLessThanOrEqual(KICK_MAX_METERS + 1e-6);
    // The same moment reads the same, however the frames fell.
    expect(kickShape(0)).toBe(0);
    expect(kickShape(0.1)).toBeGreaterThan(0);
  });

  it('lets a harder hit take over and ignores a softer one', () => {
    const kick = new CameraKick();
    kick.hit(0, -10);
    const strong = kick.level;
    kick.hit(0, -2);
    expect(kick.level).toBe(strong);
    kick.hit(-14, 0);
    expect(kick.level).toBeGreaterThan(strong);
  });
});
