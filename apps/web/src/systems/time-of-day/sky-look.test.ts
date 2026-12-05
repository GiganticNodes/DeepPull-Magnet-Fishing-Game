import { describe, expect, it } from 'vitest';

import {
  BakeThrottle,
  MIN_BAKE_SECONDS,
  NIGHT_LIGHT,
  ambientLevel,
  createSkyLook,
  environmentKey,
  hexOf,
  moonLevel,
  skyLookAt,
  type SkyLook,
} from './sky-look.ts';

const CLEAR = { overcast: 0, rain: 0 };
const OVERCAST = { overcast: 1, rain: 0 };
const RAIN = { overcast: 1, rain: 1 };

function lookAt(hour: number, mix = CLEAR): SkyLook {
  return skyLookAt(hour, mix, createSkyLook());
}

function brightness(color: readonly number[]): number {
  return (color[0] ?? 0) + (color[1] ?? 0) + (color[2] ?? 0);
}

describe('the look of the sky', () => {
  it('keeps the placeholder sky at midday: the same haze and sun', () => {
    const noon = lookAt(12.75);
    expect(hexOf(noon.skyColor)).toBe('#bcd6e2');
    expect(noon.lightIntensity).toBeCloseTo(2.4);
    expect(noon.lightDirection[1]).toBeGreaterThan(0.8);
    expect(noon.lampGlow).toBe(0);
    expect(noon.fireflies).toBe(0);
    expect(noon.night).toBe(false);
  });

  it('is dark at night, lit by the moon from above, with the lamps on and fireflies out', () => {
    const night = lookAt(0);
    expect(night.night).toBe(true);
    expect(brightness(night.skyColor)).toBeLessThan(0.4);
    expect(night.lightDirection[1]).toBeGreaterThan(0.3);
    expect(night.lightIntensity).toBeCloseTo(NIGHT_LIGHT.moon);
    expect(night.lightIntensity).toBeLessThan(lookAt(12).lightIntensity / 2);
    expect(night.lightColor[2]).toBeGreaterThan(night.lightColor[0]);
    expect(night.lampGlow).toBe(1);
    expect(night.fireflies).toBe(1);
  });

  it('warms the light in the golden hour', () => {
    const golden = lookAt(19);
    expect(golden.phase).toBe('golden');
    expect(golden.lightColor[0]).toBeGreaterThan(golden.lightColor[2] + 0.25);
    expect(golden.lightIntensity).toBeLessThan(lookAt(12).lightIntensity);
  });

  it('swaps the sun for the moon at twilight with no light at all, so nothing jumps', () => {
    const before = lookAt(20.12);
    const after = lookAt(20.16);
    expect(before.lightIntensity).toBeLessThan(0.03);
    expect(after.lightIntensity).toBeLessThan(0.03);
  });

  it('changes smoothly through the whole day', () => {
    let previous = lookAt(0);
    for (let minute = 1; minute <= 24 * 60; minute += 1) {
      const next = lookAt(minute / 60);
      expect(Math.abs(next.lightIntensity - previous.lightIntensity)).toBeLessThan(0.1);
      expect(Math.abs(brightness(next.skyColor) - brightness(previous.skyColor))).toBeLessThan(
        0.08,
      );
      previous = next;
    }
  });

  it('lays a white morning fog that closes in, and lifts it later', () => {
    const morning = lookAt(6.5);
    expect(morning.fogNearScale).toBeLessThan(0.3);
    expect(morning.fogFarScale).toBeLessThan(0.5);
    const afternoon = lookAt(15);
    expect(afternoon.fogNearScale).toBe(1);
    expect(afternoon.fogFarScale).toBe(1);
  });

  it('greys the sky and dims the sun under clouds, and more in rain', () => {
    const clear = lookAt(13);
    const overcast = lookAt(13, OVERCAST);
    const rain = lookAt(13, RAIN);
    expect(overcast.lightIntensity).toBeLessThan(clear.lightIntensity * 0.4);
    expect(rain.lightIntensity).toBeLessThan(overcast.lightIntensity);
    expect(rain.fogFarScale).toBeLessThan(overcast.fogFarScale);
    // Grey: the channels draw together.
    const spread = (color: readonly number[]) => Math.max(...color) - Math.min(...color);
    expect(spread(overcast.skyColor)).toBeLessThan(spread(clear.skyColor));
    expect(rain.fireflies).toBe(0);
  });

  it('mutes the world more in a heavy rain than in a drizzle', () => {
    const drizzle = skyLookAt(13, RAIN, createSkyLook(), 0.3);
    const heavy = skyLookAt(13, RAIN, createSkyLook(), 1);
    expect(drizzle.rainStrength).toBe(0.3);
    expect(heavy.lightIntensity).toBeLessThan(drizzle.lightIntensity);
    expect(heavy.fogFarScale).toBeLessThan(drizzle.fogFarScale);
    expect(heavy.hemisphereIntensity).toBeLessThan(drizzle.hemisphereIntensity);
    // Rain drains the warm color out of the light.
    const spread = (color: readonly number[]) => Math.max(...color) - Math.min(...color);
    expect(spread(heavy.lightColor)).toBeLessThan(spread(lookAt(13, OVERCAST).lightColor));
    // A strength never outruns the rain share.
    expect(skyLookAt(13, OVERCAST, createSkyLook(), 1).rainStrength).toBe(0);
  });

  it('never opens the fog past the preset: the streaming edge stays hidden', () => {
    for (let minute = 0; minute < 24 * 60; minute += 10) {
      for (const mix of [CLEAR, OVERCAST, RAIN]) {
        const look = lookAt(minute / 60, mix);
        expect(look.fogFarScale).toBeLessThanOrEqual(1);
        expect(look.fogNearScale).toBeLessThanOrEqual(1);
        expect(look.fogNearScale).toBeGreaterThan(0);
      }
    }
  });
});

describe('the light of the night', () => {
  const MIXES = [
    ['clear', CLEAR, 0],
    ['overcast', OVERCAST, 0],
    ['drizzle', RAIN, 0.3],
    ['downpour', RAIN, 1],
  ] as const;

  /** The light on a surface facing up: the sky light and the moon (or the sun). */
  const total = (look: SkyLook) => ambientLevel(look) + moonLevel(look);

  it('never falls under the floor from dusk to dawn, in any weather', () => {
    for (const [, mix, strength] of MIXES) {
      for (let minute = 0; minute < 24 * 60; minute += 5) {
        const look = skyLookAt(minute / 60, mix, createSkyLook(), strength);
        if (!look.night) continue;
        expect(total(look)).toBeGreaterThanOrEqual(NIGHT_LIGHT.floor - 1e-4);
        expect(ambientLevel(look)).toBeGreaterThanOrEqual(NIGHT_LIGHT.ambientFloor - 1e-4);
      }
    }
  });

  it('keeps the darkest night within a few times the clearest, not ten', () => {
    const clear = total(lookAt(1));
    const downpour = total(skyLookAt(1, RAIN, createSkyLook(), 1));
    expect(downpour).toBeLessThan(clear);
    expect(downpour).toBeGreaterThan(clear / 2.5);
  });

  it('stays a night: far darker than the day, the sky light a cool blue', () => {
    const clearDay = total(lookAt(13));
    const greyDay = total(lookAt(13, OVERCAST));
    for (const [, mix, strength] of MIXES) {
      const look = skyLookAt(2, mix, createSkyLook(), strength);
      expect(total(look)).toBeLessThan(clearDay / 5);
      expect(total(look)).toBeLessThan(greyDay / 2);
      const [r, g, b] = look.hemisphereSky;
      expect(b).toBeGreaterThan(g);
      expect(g).toBeGreaterThan(r);
    }
  });

  it('keeps a street lamp many times brighter than the night around it', () => {
    // A lamp's light (`NightLights.tsx`: 2.2, warm, 15 m reach) 5 m away, linear falloff.
    const lamp = 2.2 * (1 - 5 / 15) * 0.8;
    for (const [, mix, strength] of MIXES) {
      expect(lamp).toBeGreaterThan(6 * total(skyLookAt(23, mix, createSkyLook(), strength)));
    }
  });

  it('lifts the night smoothly, with no jump at the swap of the sun for the moon', () => {
    for (const [, mix, strength] of MIXES) {
      let previous = total(skyLookAt(18, mix, createSkyLook(), strength));
      for (let minute = 18 * 60 + 1; minute <= 30 * 60; minute += 1) {
        const next = total(skyLookAt((minute / 60) % 24, mix, createSkyLook(), strength));
        expect(Math.abs(next - previous)).toBeLessThan(0.006);
        previous = next;
      }
    }
  });

  it('leaves the day as it was', () => {
    const noon = lookAt(12.75);
    expect(noon.hemisphereIntensity).toBeCloseTo(1.1);
    expect(hexOf(noon.hemisphereSky)).toBe('#bcd6e2');
    expect(lookAt(13, OVERCAST).lightIntensity).toBeCloseTo(2.4 * 0.28, 1);
  });
});

describe('the environment key', () => {
  it('stays the same through a quiet midday and changes at sunset', () => {
    expect(environmentKey(lookAt(12.6))).toBe(environmentKey(lookAt(12.62)));
    expect(environmentKey(lookAt(19.5))).not.toBe(environmentKey(lookAt(20.5)));
  });

  it('changes when the weather turns', () => {
    expect(environmentKey(lookAt(12, CLEAR))).not.toBe(environmentKey(lookAt(12, RAIN)));
  });

  it('asks for a bake at most every few seconds through a whole day', () => {
    const throttle = new BakeThrottle();
    let bakes = 0;
    let last = -Infinity;
    for (let second = 0; second < 1_440; second += 0.5) {
      const look = lookAt(second / 60);
      if (throttle.want(environmentKey(look), second)) {
        expect(second - last).toBeGreaterThanOrEqual(MIN_BAKE_SECONDS);
        last = second;
        bakes += 1;
      }
    }
    expect(bakes).toBeLessThanOrEqual(1_440 / MIN_BAKE_SECONDS);
    expect(bakes).toBeGreaterThan(20);
  });
});

describe('the bake throttle', () => {
  it('bakes a new key at once, the same key never, and a change that came too soon later', () => {
    const throttle = new BakeThrottle();
    expect(throttle.want(1, 0)).toBe(true);
    expect(throttle.want(1, 100)).toBe(false);
    expect(throttle.want(2, 101)).toBe(true);
    expect(throttle.want(3, 102)).toBe(false);
    expect(throttle.want(3, 101 + MIN_BAKE_SECONDS)).toBe(true);
    throttle.reset();
    expect(throttle.want(3, 101 + MIN_BAKE_SECONDS)).toBe(true);
  });
});
