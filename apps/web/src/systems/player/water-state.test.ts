import { afterEach, describe, expect, it } from 'vitest';

import {
  DEEP_FROM,
  DRY,
  DRY_SECONDS,
  FLOAT_RISE_SPEED,
  MODE_HYSTERESIS,
  SHALLOW_FROM,
  STROKE_RISE_SPEED,
  STROKE_SURGE,
  SWIM_ENTER_DEPTH,
  SWIM_LEAVE_DEPTH,
  SWIM_WATERLINE_METERS,
  WADE_FROM,
  WATER_SPEEDS,
  floatHeight,
  floatStep,
  isSwimming,
  nextWaterMode,
  nextWetness,
  noteSplash,
  playerWater,
  splashStrength,
  strokeVelocity,
  wakeInterval,
  waterClip,
  waterTopSpeed,
  type WaterMode,
} from './water-state.ts';

describe('the depth of the water', () => {
  it('keeps the player dry on land and in a film of water', () => {
    expect(nextWaterMode('dry', 0, undefined)).toBe('dry');
    expect(nextWaterMode('dry', SHALLOW_FROM - 0.01, 0.05)).toBe('dry');
  });

  it('wades by the water over the feet: ankles, knees, hips', () => {
    expect(nextWaterMode('dry', 0.15, 0.15)).toBe('shallow');
    expect(nextWaterMode('shallow', 0.5, 0.5)).toBe('wade');
    expect(nextWaterMode('wade', 1, 1)).toBe('deep');
  });

  it('swims where the bed lies deeper than the chest, whatever the feet', () => {
    // Fallen in from a dock: the feet are still near the surface, the bed is deep.
    expect(nextWaterMode('dry', 0.1, 3)).toBe('swim');
    expect(nextWaterMode('deep', 1.1, SWIM_ENTER_DEPTH)).toBe('swim');
    expect(nextWaterMode('deep', 1.1, SWIM_ENTER_DEPTH - 0.01)).toBe('deep');
  });

  it('stands up again only once the bed is shallower than the leave depth', () => {
    expect(nextWaterMode('swim', SWIM_WATERLINE_METERS, SWIM_LEAVE_DEPTH + 0.01)).toBe('swim');
    // The feet go down to the bed: its depth is the wading depth.
    expect(nextWaterMode('swim', SWIM_WATERLINE_METERS, SWIM_LEAVE_DEPTH - 0.01)).toBe('deep');
    expect(nextWaterMode('swim', SWIM_WATERLINE_METERS, 0.5)).toBe('wade');
  });

  it('never flickers at a bound: a mode holds until the water is a margin shallower', () => {
    const near = WADE_FROM - MODE_HYSTERESIS / 2;
    expect(nextWaterMode('shallow', near, near)).toBe('shallow');
    expect(nextWaterMode('wade', near, near)).toBe('wade');
    expect(nextWaterMode('wade', WADE_FROM - MODE_HYSTERESIS - 0.01, 0.2)).toBe('shallow');
    const deep = DEEP_FROM - MODE_HYSTERESIS / 2;
    expect(nextWaterMode('deep', deep, deep)).toBe('deep');
    expect(nextWaterMode('wade', deep, deep)).toBe('wade');
  });

  it('uses the feet where the bed is not known', () => {
    expect(nextWaterMode('dry', 0.5, undefined)).toBe('wade');
    expect(nextWaterMode('dry', 1.5, undefined)).toBe('swim');
  });
});

describe('speeds in the water', () => {
  it('keeps the dry pace on land', () => {
    expect(waterTopSpeed('dry', 2.7, 1.5, 3.8)).toBe(2.7);
  });

  it('maps the walk and the run onto each mode, slower the deeper', () => {
    const modes: Exclude<WaterMode, 'dry'>[] = ['shallow', 'wade', 'deep'];
    let last = Infinity;
    for (const mode of modes) {
      expect(waterTopSpeed(mode, 1.5, 1.5, 3.8)).toBe(WATER_SPEEDS[mode][0]);
      expect(waterTopSpeed(mode, 3.8, 1.5, 3.8)).toBe(WATER_SPEEDS[mode][1]);
      expect(WATER_SPEEDS[mode][1]).toBeLessThan(last);
      last = WATER_SPEEDS[mode][1];
    }
    expect(waterTopSpeed('wade', 2.65, 1.5, 3.8)).toBeCloseTo(1.3, 9);
  });

  it('swims slower than the walk, and faster with the run binding', () => {
    const [stroke, crawl] = WATER_SPEEDS.swim;
    expect(stroke).toBeLessThan(1.5);
    expect(crawl).toBeGreaterThan(stroke);
    expect(crawl).toBeLessThan(3.8);
  });
});

describe('the float', () => {
  it('rides with the chin over the surface, bobbing a little', () => {
    const level = -0.5;
    for (let t = 0; t < 5; t += 0.1) {
      const y = floatHeight(level, t);
      expect(Math.abs(y - (level - SWIM_WATERLINE_METERS))).toBeLessThanOrEqual(0.0121);
    }
  });

  it('settles a swimmer who dropped in, without bouncing out of the water', () => {
    const target = -1.9;
    // Off a dock: the feet hit the water falling at 6 m/s, a little over the float line.
    let motion = { y: -1.6, vy: -6 };
    let lowest = motion.y;
    for (let step = 0; step < 300; step += 1) {
      motion = floatStep(motion, target, 1 / 60);
      lowest = Math.min(lowest, motion.y);
      expect(motion.vy).toBeLessThanOrEqual(FLOAT_RISE_SPEED);
    }
    // It dips under by its momentum, and not to the bed of a lake.
    expect(lowest).toBeLessThan(target - 0.1);
    expect(lowest).toBeGreaterThan(target - 1);
    expect(motion.y).toBeCloseTo(target, 3);
    // Critically damped: it never rises past the float line.
    let rising = { y: -3, vy: 0 };
    for (let step = 0; step < 300; step += 1) {
      rising = floatStep(rising, target, 1 / 60);
      expect(rising.y).toBeLessThanOrEqual(target + 1e-6);
    }
  });
});

describe('splashes', () => {
  it('grows with the speed going in, a drop from a dock the biggest', () => {
    const step = splashStrength(1.2, 0);
    const run = splashStrength(3.8, 0);
    const drop = splashStrength(1.5, 5);
    expect(step).toBeGreaterThanOrEqual(0.15);
    expect(run).toBeGreaterThan(step);
    expect(drop).toBeGreaterThan(run);
    expect(splashStrength(30, 30)).toBe(1);
  });

  it('counts every splash with its kind, size, and place', () => {
    const before = playerWater.splashes;
    noteSplash('jump', 2, 4, 5);
    expect(playerWater.splashes).toBe(before + 1);
    expect(playerWater).toMatchObject({ splash: 1, splashKind: 'jump', splashX: 4, splashZ: 5 });
    noteSplash('entry', 0.3, 0, 0);
    expect(playerWater.splashKind).toBe('entry');
  });
});

describe('the stroke on Space (bug 137)', () => {
  it('bobs the floating body up a few centimeters and lets it settle back', () => {
    const target = floatHeight(0, 0);
    let motion = { y: target, vy: STROKE_RISE_SPEED };
    let peak = 0;
    for (let index = 0; index < 120; index += 1) {
      motion = floatStep(motion, target, 1 / 60);
      peak = Math.max(peak, motion.y - target);
    }
    expect(peak).toBeGreaterThan(0.06);
    expect(peak).toBeLessThan(0.12);
    expect(Math.abs(motion.y - target)).toBeLessThan(0.005);
  });

  it('glides on along the heading, never past the crawl', () => {
    const still = strokeVelocity({ x: 0, z: 0 }, 0);
    expect(still.x).toBeCloseTo(0, 9);
    expect(still.z).toBeCloseTo(STROKE_SURGE, 9);
    const fast = strokeVelocity({ x: 0, z: WATER_SPEEDS.swim[1] }, 0);
    expect(Math.hypot(fast.x, fast.z)).toBeCloseTo(WATER_SPEEDS.swim[1], 9);
  });
});

describe('wet clothes', () => {
  it('soaks up to the water line, a swimmer up to the neck', () => {
    const wading = nextWetness(DRY, 'wade', 0.5, 1);
    expect(wading.amount).toBe(1);
    expect(wading.line).toBeCloseTo(0.56, 9);
    expect(nextWetness(wading, 'swim', 1.4, 0.1).line).toBe(1.5);
  });

  it('keeps the highest line while wet, and dries over a while after', () => {
    const swum = nextWetness(DRY, 'swim', 1.4, 1);
    const back = nextWetness(swum, 'shallow', 0.1, 0.1);
    expect(back.line).toBe(1.5);
    let out = back;
    out = nextWetness(out, 'dry', 0, DRY_SECONDS / 2);
    expect(out.amount).toBeCloseTo(0.5, 9);
    expect(out.line).toBe(1.5);
    out = nextWetness(out, 'dry', 0, DRY_SECONDS);
    expect(out).toBe(DRY);
    // A dry body starts over at the new water line.
    expect(nextWetness(out, 'shallow', 0.1, 0.1).line).toBeCloseTo(0.16, 9);
  });
});

describe('the clip in the water', () => {
  it('plays the dry clips on land and in shallow water', () => {
    expect(waterClip('dry', false, 1.5, false)).toBeUndefined();
    expect(waterClip('shallow', false, 1.5, false)).toBeUndefined();
  });

  it('wades at the ground speed and stands still in deep water', () => {
    expect(waterClip('wade', false, 0.9, false)).toEqual({ clip: 'wade', timeScale: 1 });
    expect(waterClip('deep', false, 0.45, false)).toEqual({ clip: 'wade', timeScale: 0.5 });
    expect(waterClip('deep', false, 0, false)).toEqual({ clip: 'idle', timeScale: 1 });
  });

  it('treads water, swims the breaststroke, and the crawl with the run binding', () => {
    expect(waterClip('swim', false, 0, false)?.clip).toBe('swim_idle');
    expect(waterClip('swim', false, 0.9, false)).toEqual({ clip: 'swim', timeScale: 1 });
    expect(waterClip('swim', false, 1.5, true)).toEqual({ clip: 'swim_fast', timeScale: 1 });
    // The run binding while still slow keeps the breaststroke.
    expect(waterClip('swim', false, 0.5, true)?.clip).toBe('swim');
    expect(waterClip('swim', false, Number.NaN, false)?.clip).toBe('swim_idle');
  });

  it('holds the climb out for the rig to pose by its clock', () => {
    expect(waterClip('swim', true, 0, false)).toEqual({ clip: 'climb_out', timeScale: 0 });
  });
});

describe('rings on the water', () => {
  it('spread from a body in the water, faster while it moves', () => {
    expect(wakeInterval('dry', 2)).toBeUndefined();
    expect(wakeInterval('shallow', 0)).toBeUndefined();
    for (const mode of ['wade', 'deep', 'swim'] as const) {
      const still = wakeInterval(mode, 0);
      const moving = wakeInterval(mode, 1);
      expect(still).toBeDefined();
      expect(moving).toBeLessThan(still ?? 0);
    }
  });
});

describe('swimming', () => {
  afterEach(() => {
    playerWater.mode = 'dry';
    playerWater.climbSeconds = -1;
  });

  it('counts while swimming and while climbing out, never while wading', () => {
    expect(isSwimming()).toBe(false);
    playerWater.mode = 'deep';
    expect(isSwimming()).toBe(false);
    playerWater.mode = 'swim';
    expect(isSwimming()).toBe(true);
    playerWater.mode = 'dry';
    playerWater.climbSeconds = 0.5;
    expect(isSwimming()).toBe(true);
  });
});
