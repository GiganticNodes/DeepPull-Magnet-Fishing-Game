import { describe, expect, it } from 'vitest';

import {
  ABS_LEVEL,
  BrakeSounds,
  absLevel,
  brakePressure,
  createBrakeLoops,
  padLevel,
  type BrakeFrame,
  type BrakeShot,
} from './brake-sounds.ts';
import { VehicleEvents, type VehicleFrame, type VehicleShot } from './vehicle-events.ts';

const DRIVING: BrakeFrame = {
  dt: 1 / 120,
  fresh: true,
  atWheel: true,
  running: true,
  speed: 14,
  pressure: 0,
  handbrake: false,
  grip: 0.18,
  inContact: 4,
  surface: 'asphalt',
  gear: '3',
};

/** Steps `sounds` through `frames` and returns the ids it started, in order. */
function heard(sounds: BrakeSounds, frames: readonly BrakeFrame[]): string[] {
  const loops = createBrakeLoops();
  const out: BrakeShot[] = [];
  const ids: string[] = [];
  for (const frame of frames) ids.push(...sounds.step(frame, loops, out).map((shot) => shot.id));
  return ids;
}

/** A stop from `from` m/s at `decel` m/s² with `pressure` and `grip`, frames twice per step. */
function stop(from: number, decel: number, extra: Partial<BrakeFrame>): BrakeFrame[] {
  const frames: BrakeFrame[] = [];
  let speed = from;
  let index = 0;
  while (speed > 0) {
    const fresh = index % 2 === 0;
    if (fresh) speed = Math.max(0, speed - decel / 60);
    frames.push({ ...DRIVING, ...extra, speed, fresh });
    index += 1;
  }
  for (let rest = 0; rest < 20; rest += 1) frames.push({ ...DRIVING, ...extra, speed: 0 });
  return frames;
}

describe('the brakes', () => {
  it('rub the pads from the brake pressure, clearest at low speed, silent standing still', () => {
    expect(padLevel(0, 5)).toBe(0);
    expect(padLevel(1, 0)).toBe(0);
    expect(padLevel(0.5, 4)).toBeGreaterThan(0);
    expect(padLevel(1, 4)).toBeGreaterThan(padLevel(0.5, 4));
    // Under the tires and the wind at speed, not gone.
    expect(padLevel(1, 30)).toBeLessThan(padLevel(1, 5));
    expect(padLevel(1, 30)).toBeGreaterThan(0);
    // The handbrake holds the brakes fully on.
    expect(brakePressure(0.2, true)).toBe(1);
    expect(brakePressure(0.2, false)).toBe(0.2);
  });

  it('chirp the ABS only in an emergency stop at the grip limit at speed', () => {
    expect(absLevel(1, 0.8, 14)).toBeCloseTo(ABS_LEVEL);
    // A firm stop on the pedal: a third of the grip, no ABS.
    expect(absLevel(1, 0.34, 14)).toBe(0);
    expect(absLevel(0.5, 0.8, 14)).toBe(0);
    expect(absLevel(1, 0.8, 1)).toBe(0);
  });

  it('steer the loops from the physics: a firm stop scrubs faintly, an emergency stop squeals', () => {
    const sounds = new BrakeSounds();
    const loops = createBrakeLoops();
    sounds.step({ ...DRIVING, pressure: 1, grip: 0.34 }, loops, []);
    expect(loops.pad).toBeGreaterThan(0.1);
    expect(loops.slide).toBeGreaterThan(0.05);
    expect(loops.slide).toBeLessThan(0.3);
    expect(loops.abs).toBe(0);
    expect(loops.slideId).toBe('tire-squeal-loop');
    sounds.step({ ...DRIVING, handbrake: true, grip: 0.8 }, loops, []);
    expect(loops.slide).toBeGreaterThan(0.6);
    expect(loops.abs).toBeGreaterThan(0);
    // The brake key with nothing happening at the tires: no scrub.
    sounds.step({ ...DRIVING, pressure: 1, grip: 0.1 }, loops, []);
    expect(loops.slide).toBe(0);
    // Gravel and grass slide with their own sound.
    sounds.step({ ...DRIVING, handbrake: true, grip: 0.8, surface: 'gravel' }, loops, []);
    expect(loops.slideId).toBe('tire-slide-gravel');
    // Away from the wheel nothing sounds.
    sounds.step({ ...DRIVING, atWheel: false, pressure: 1, grip: 0.8 }, loops, []);
    expect(loops.pad + loops.slide + loops.abs).toBe(0);
  });

  it('pull and release the handbrake lever with Space at the wheel', () => {
    const sounds = new BrakeSounds();
    expect(
      heard(sounds, [
        { ...DRIVING, speed: 0 },
        { ...DRIVING, speed: 0, handbrake: true },
        { ...DRIVING, speed: 0, handbrake: true },
        { ...DRIVING, speed: 0 },
      ]),
    ).toEqual(['handbrake', 'handbrake-release']);
  });

  it('settle the body once a braked stop is complete, after the stop and not before', () => {
    const ids = heard(new BrakeSounds(), stop(12, 6, { pressure: 1, grip: 0.34 }));
    expect(ids.filter((id) => id === 'vehicle-settle-creak')).toHaveLength(1);
    // A crawl to a stop is no stop worth a creak; nor is coasting.
    expect(heard(new BrakeSounds(), stop(2, 3, { pressure: 1 }))).not.toContain(
      'vehicle-settle-creak',
    );
    expect(heard(new BrakeSounds(), stop(12, 1, { pressure: 0 }))).not.toContain(
      'vehicle-settle-creak',
    );
  });

  it('clunk as the gearbox takes up reverse and drive again, not as the gears climb', () => {
    const sounds = new BrakeSounds();
    const ids = heard(sounds, [
      { ...DRIVING, speed: 0, gear: '1' },
      { ...DRIVING, speed: 0, gear: 'R' },
      { ...DRIVING, speed: -2, gear: 'R' },
      { ...DRIVING, speed: 0, gear: '1' },
      { ...DRIVING, speed: 8, gear: '2' },
    ]);
    expect(ids).toEqual(['reverse-engage-clunk', 'reverse-engage-clunk']);
    // Sitting down in a vehicle that shows no gear yet is no change of gear.
    expect(
      heard(new BrakeSounds(), [
        { ...DRIVING, gear: '' },
        { ...DRIVING, gear: 'R' },
      ]),
    ).toEqual([]);
  });

  it('throw gravel once as a tire breaks away on loose ground', () => {
    const sounds = new BrakeSounds();
    const sliding = { ...DRIVING, surface: 'gravel' as const, handbrake: true, grip: 0.9 };
    const ids = heard(sounds, [{ ...DRIVING, surface: 'gravel' }, sliding, sliding, sliding]);
    expect(ids.filter((id) => id === 'gravel-spray')).toHaveLength(1);
    // Asphalt throws nothing.
    expect(
      heard(new BrakeSounds(), [DRIVING, { ...DRIVING, handbrake: true, grip: 0.9 }]),
    ).not.toContain('gravel-spray');
  });
});

describe('the drive between physics steps', () => {
  const contact = new Float32Array([1, 1, 1, 1]);
  const spring = new Float32Array([0.3, 0.3, 0.3, 0.3]);
  const base: VehicleFrame = {
    dt: 1 / 180,
    fresh: true,
    kind: 'car',
    running: true,
    speed: 10,
    revs: 0.4,
    throttle: 0.3,
    brake: 0,
    gear: '2',
    wheels: 4,
    contact,
    spring,
    restLength: 0.3,
    travel: 0.2,
    waterDepth: 0,
    wetRoad: false,
    headlamps: false,
  };

  it('bump on a pothole when frames come three times as fast as physics steps', () => {
    const events = new VehicleEvents(() => 0.5);
    const out: VehicleShot[] = [];
    spring.fill(0.3);
    for (let index = 0; index < 6; index += 1)
      events.step({ ...base, fresh: index % 3 === 0 }, out);
    // The springs snap shut in one physics step, read on the next fresh frame.
    spring.fill(0.25);
    const ids: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      ids.push(...events.step({ ...base, fresh: index === 0 }, out).map((shot) => shot.id));
    }
    expect(ids).toEqual(['suspension-bump']);
  });

  it('hear a hard stop by the speed lost between steps, not between frames', () => {
    const events = new VehicleEvents(() => 0.5);
    const out: VehicleShot[] = [];
    const ids: string[] = [];
    // A firm stop on the pedal: 5.3 m/s² (under the hard stop's 6), frames 3 to a step.
    let speed = 14;
    for (let index = 0; index < 90; index += 1) {
      const fresh = index % 3 === 0;
      if (fresh) speed -= 5.3 / 60;
      ids.push(...events.step({ ...base, speed, brake: 1, fresh }, out).map((shot) => shot.id));
    }
    expect(ids).not.toContain('brakes');
    // An emergency stop: 9 m/s².
    for (let index = 0; index < 30; index += 1) {
      const fresh = index % 3 === 0;
      if (fresh) speed -= 9 / 60;
      ids.push(...events.step({ ...base, speed, brake: 1, fresh }, out).map((shot) => shot.id));
    }
    expect(ids).toContain('brakes');
  });
});
