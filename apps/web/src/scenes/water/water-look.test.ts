import { describe, expect, it } from 'vitest';

import { QUALITIES } from '../../systems/quality.ts';
import {
  SCENE_MAPS_REACH,
  SCENE_MAPS_RELEASE,
  WATER_STYLES,
  WATER_TIERS,
  depthColor,
  fallbackOpacity,
  fresnel,
  linearOfHex,
  mirroredSky,
  shoreDistanceChannel,
  shoreDistanceRound,
  shoreElevation,
  styleOfLake,
  styleOfLocation,
  surfaceColor,
  tierOf,
  transmittance,
  wantsSceneMaps,
  waterLight,
} from './water-look.ts';

describe('the water on each quality preset', () => {
  it('reads the scene only on medium and high, never on low', () => {
    expect(WATER_TIERS.low.sceneMaps).toBe(false);
    expect(WATER_TIERS.low.reflectionSteps).toBe(0);
    expect(WATER_TIERS.low.wetBand).toBe(false);
    expect(WATER_TIERS.medium.sceneMaps).toBe(true);
    expect(WATER_TIERS.high.sceneMaps).toBe(true);
  });

  it('never does less on a richer preset', () => {
    for (let index = 1; index < QUALITIES.length; index += 1) {
      const lower = WATER_TIERS[QUALITIES[index - 1] ?? 'low'];
      const higher = WATER_TIERS[QUALITIES[index] ?? 'low'];
      expect(higher.reflectionSteps).toBeGreaterThanOrEqual(lower.reflectionSteps);
      expect(higher.ripples).toBeGreaterThanOrEqual(lower.ripples);
      expect(higher.waveLayers).toBeGreaterThanOrEqual(lower.waveLayers);
      expect(higher.rainLayers).toBeGreaterThanOrEqual(lower.rainLayers);
    }
  });

  it('keeps the ripple count within the shader slots', () => {
    for (const quality of QUALITIES) {
      expect(WATER_TIERS[quality].ripples).toBeLessThanOrEqual(24);
      expect(WATER_TIERS[quality].ripples).toBeGreaterThan(0);
    }
  });

  it('draws with the low tier while the camera keeps no scene maps', () => {
    expect(tierOf('high', true)).toBe('high');
    expect(tierOf('high', false)).toBe('low');
    expect(tierOf('medium', false)).toBe('low');
    expect(tierOf('low', false)).toBe('low');
  });

  it('asks for the scene maps near water and lets them go a little farther away', () => {
    expect(wantsSceneMaps('medium', SCENE_MAPS_REACH - 1, false)).toBe(true);
    expect(wantsSceneMaps('medium', SCENE_MAPS_REACH + 1, false)).toBe(false);
    // Held: kept until past the release margin.
    expect(wantsSceneMaps('medium', SCENE_MAPS_REACH + SCENE_MAPS_RELEASE - 1, true)).toBe(true);
    expect(wantsSceneMaps('medium', SCENE_MAPS_REACH + SCENE_MAPS_RELEASE + 1, true)).toBe(false);
    expect(wantsSceneMaps('low', 0, false)).toBe(false);
    expect(wantsSceneMaps('high', Infinity, true)).toBe(false);
  });
});

describe('the Fresnel term', () => {
  it('reflects F0 seen straight down and everything at a glance', () => {
    expect(fresnel(1, 0.02)).toBeCloseTo(0.02, 6);
    expect(fresnel(0, 0.02)).toBeCloseTo(1, 6);
  });

  it('grows as the view flattens', () => {
    let last = 0;
    for (let cosine = 1; cosine >= 0; cosine -= 0.1) {
      const value = fresnel(cosine, 0.02);
      expect(value).toBeGreaterThanOrEqual(last);
      last = value;
    }
  });

  it('mixes what lies under the surface with the reflection by it', () => {
    const under = [0.1, 0.2, 0.3] as const;
    const sky = [0.8, 0.9, 1] as const;
    expect(surfaceColor(under, sky, 0, 0.02)).toEqual(
      sky.map((v): unknown => expect.closeTo(v, 6)),
    );
    const down = surfaceColor(under, sky, 1, 0.02);
    expect(down[0]).toBeCloseTo(0.1 + 0.7 * 0.02, 6);
  });

  it('lets the bed through the low tier more when looked into', () => {
    expect(fallbackOpacity(1, 0.02)).toBeLessThan(fallbackOpacity(0.1, 0.02));
    expect(fallbackOpacity(0, 0.02)).toBeCloseTo(1, 6);
  });
});

describe('the depth color', () => {
  const bed = [0.6, 0.5, 0.35] as const;
  const deep = [0.02, 0.05, 0.05] as const;

  it('shows the bed at the waterline and the water color far down', () => {
    expect(depthColor(bed, deep, 0, [1, 1, 1])).toEqual(
      bed.map((v): unknown => expect.closeTo(v, 6)),
    );
    const far = depthColor(bed, deep, 50, [1, 1, 1]);
    for (let channel = 0; channel < 3; channel += 1) {
      expect(far[channel]).toBeCloseTo(deep[channel] ?? 0, 4);
    }
  });

  it('swallows red first, so shallows turn green and blue', () => {
    const through = transmittance(1, WATER_STYLES.lake.absorption);
    expect(through[0]).toBeLessThan(through[1]);
    expect(through[0]).toBeLessThan(through[2]);
  });

  it('makes the pond murkier than the quarry', () => {
    const pond = transmittance(1, WATER_STYLES.pond.absorption);
    const quarry = transmittance(1, WATER_STYLES.quarry.absorption);
    for (let channel = 0; channel < 3; channel += 1) {
      expect(pond[channel]).toBeLessThan(quarry[channel] ?? 0);
    }
  });

  it('runs the rivers and leaves the still waters still', () => {
    expect(WATER_STYLES.river.flowSpeed).toBeGreaterThan(0);
    expect(WATER_STYLES.creek.flowSpeed).toBeGreaterThan(WATER_STYLES.river.flowSpeed);
    expect(WATER_STYLES.pond.flowSpeed).toBe(0);
    expect(WATER_STYLES.pond.drift).toBeLessThan(WATER_STYLES.lake.drift);
    expect(WATER_STYLES.pond.waveStrength).toBeLessThan(WATER_STYLES.lake.waveStrength);
  });
});

describe('the reflected shore', () => {
  it('meets a round shore along the ray', () => {
    // From the center of a basin of radius 20 any direction meets the shore 20 m out.
    expect(shoreDistanceRound(0, 0, 1, 0, 0, 0, 20)).toBeCloseTo(20, 6);
    // 5 m east of the center, looking west: 25 m.
    expect(shoreDistanceRound(5, 0, -1, 0, 0, 0, 20)).toBeCloseTo(25, 6);
  });

  it('meets the bank of a channel across it and far away along it', () => {
    // A channel along +X, 6 m wide, from its middle line looking north (+Z): 3 m.
    expect(shoreDistanceChannel(0, 0, 0, 1, 0, 0, 1, 0, 3)).toBeCloseTo(3, 6);
    expect(shoreDistanceChannel(0, 1, 0, -1, 0, 0, 1, 0, 3)).toBeCloseTo(4, 6);
    expect(shoreDistanceChannel(0, 0, 1, 0, 0, 0, 1, 0, 3)).toBeGreaterThan(1000);
  });

  it('stands the tree line lower the farther the shore', () => {
    expect(shoreElevation(10, 12, 6)).toBeGreaterThan(shoreElevation(40, 12, 6));
  });
});

describe('the light of the water', () => {
  const midday = {
    hemisphereSky: [188 / 255, 214 / 255, 226 / 255] as const,
    hemisphereIntensity: 1.1,
    lightIntensity: 2.4,
    sunElevation: 60,
  };

  it('is 1 at a clear midday', () => {
    expect(waterLight(midday)).toBeCloseTo(1, 2);
  });

  it('is dimmer under clouds and dark at night, but never black', () => {
    const overcast = { ...midday, hemisphereSky: [0.64, 0.68, 0.7] as const, lightIntensity: 0.7 };
    const night = {
      hemisphereSky: [0.17, 0.23, 0.37] as const,
      hemisphereIntensity: 0.55,
      lightIntensity: 0.4,
      sunElevation: -30,
    };
    expect(waterLight(overcast)).toBeLessThan(waterLight(midday));
    expect(waterLight(night)).toBeLessThan(0.25);
    expect(waterLight(night)).toBeGreaterThan(0);
  });

  it('mirrors the sky: the horizon is the fog color, overhead deeper', () => {
    const horizon: [number, number, number] = [0, 0, 0];
    const zenith: [number, number, number] = [0, 0, 0];
    mirroredSky([0.74, 0.84, 0.89], [0.74, 0.84, 0.89], horizon, zenith);
    expect(horizon).toEqual(linearOfHex('#bdd6e3').map((v): unknown => expect.closeTo(v, 2)));
    expect(zenith[0] + zenith[1] + zenith[2]).toBeLessThan(horizon[0] + horizon[1] + horizon[2]);
  });
});

describe('the kinds of water', () => {
  it('gives each location its water', () => {
    expect(styleOfLocation('village-pond')).toBe('pond');
    expect(styleOfLocation('forest-lake')).toBe('lake');
    expect(styleOfLocation('city-river')).toBe('river');
    expect(styleOfLocation('bridge-creek')).toBe('creek');
    expect(styleOfLocation('quarry-lake')).toBe('quarry');
    expect([1, 2, 3, 4].map(styleOfLake)).toEqual(['pond', 'lake', 'river', 'quarry']);
  });
});
