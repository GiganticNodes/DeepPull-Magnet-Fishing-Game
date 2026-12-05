import { describe, expect, it } from 'vitest';

import { levelForDistance, levelSwitches } from '../../assets/model-levels.ts';
import { QUALITIES, QUALITY_PRESETS, shadowCastDistance } from '../quality.ts';
import {
  BUILDING_HOLD_MARGIN,
  PLACED_OVERLAP_METERS,
  buildingCrossfade,
  buildingFade,
  buildingFarFrom,
  buildingFarReach,
  buildingNearReach,
  holdsFar,
  holdsNear,
  nearLevelBounds,
  placedLevelAt,
  placedModelYields,
} from './building-far.ts';
import { dressingLevelBounds } from './dressing-models.ts';
import { LOT_REFRESH_METERS, lotLevelBounds } from './lot-levels.ts';

describe('building far bands', () => {
  it('crossfades buildings into their impostors at 2.4 to 3 times the first LOD distance', () => {
    expect(buildingCrossfade(QUALITY_PRESETS.low)).toEqual({ from: 72, to: 90, width: 18 });
    expect(buildingCrossfade(QUALITY_PRESETS.medium)).toEqual({ from: 120, to: 150, width: 30 });
    expect(buildingCrossfade(QUALITY_PRESETS.high)).toEqual({ from: 192, to: 240, width: 48 });
  });

  it('lies past every coarser level, past the shadows, and well inside the loaded land', () => {
    for (const quality of QUALITIES) {
      const preset = QUALITY_PRESETS[quality];
      const { from, to } = buildingCrossfade(preset);
      // The lots' and the landmarks' coarsest levels begin before the crossfade.
      const lots = lotLevelBounds('building', preset, 3);
      const landmarks = dressingLevelBounds('landmark', preset, 3);
      expect(from).toBeGreaterThan(lots[1] ?? Infinity);
      expect(from).toBeGreaterThan(landmarks[1] ?? Infinity);
      // No impostor stands where the sun's shadow map reaches (audit A: no far casters).
      expect(buildingFarFrom(preset)).toBeGreaterThan(shadowCastDistance(preset));
      expect(to + BUILDING_HOLD_MARGIN).toBeLessThan(preset.loadRadius);
    }
  });

  it('fades linearly over the band, from nothing to all', () => {
    const preset = QUALITY_PRESETS.medium;
    expect(buildingFade(preset, 100)).toBe(0);
    expect(buildingFade(preset, 120)).toBe(0);
    expect(buildingFade(preset, 135)).toBeCloseTo(0.5, 9);
    expect(buildingFade(preset, 150)).toBe(1);
    expect(buildingFade(preset, 400)).toBe(1);
  });

  it('holds every copy on both sides past each end of the crossfade (the hysteresis)', () => {
    for (const quality of QUALITIES) {
      const preset = QUALITY_PRESETS[quality];
      const { from, to } = buildingCrossfade(preset);
      expect(buildingNearReach(preset)).toBe(to + BUILDING_HOLD_MARGIN);
      expect(buildingFarFrom(preset)).toBe(from - BUILDING_HOLD_MARGIN);
      // Between two refills the camera moves less than a refill's way: a copy sorted at any
      // distance is still held by each side that draws any of its pixels where it is now.
      for (let sorted = 0; sorted < preset.loadRadius; sorted += 0.5) {
        for (const moved of [-LOT_REFRESH_METERS, 0, LOT_REFRESH_METERS]) {
          const now = Math.max(0, sorted + moved);
          const fade = buildingFade(preset, now);
          if (fade < 1) expect(holdsNear(preset, sorted)).toBe(true);
          if (fade > 0) expect(holdsFar(preset, sorted, 10)).toBe(true);
        }
      }
      expect(holdsNear(preset, buildingNearReach(preset))).toBe(false);
      expect(holdsFar(preset, buildingFarFrom(preset) - 0.01, 10)).toBe(false);
      expect(holdsFar(preset, buildingFarReach(preset, 10) - 0.01, 10)).toBe(true);
      expect(holdsFar(preset, buildingFarReach(preset, 10), 10)).toBe(false);
    }
  });

  it('ends a building’s coarsest level at the near reach only when its impostor is drawn', () => {
    const preset = QUALITY_PRESETS.medium;
    const bounds = lotLevelBounds('building', preset, 3);
    expect(nearLevelBounds(bounds, preset, false)).toEqual(bounds);
    expect(nearLevelBounds(bounds, preset, true)).toEqual([
      bounds[0],
      bounds[1],
      buildingNearReach(preset),
    ]);
    expect(nearLevelBounds([], preset, true)).toEqual([]);
  });

  it('hands Town’s placed models over to the same level, away from any level switch', () => {
    for (const quality of QUALITIES) {
      const preset = QUALITY_PRESETS[quality];
      const { from, to } = buildingCrossfade(preset);
      // Every building model's finest level reaches at least 5 m from its center.
      for (const radius of [5, 6.3, 8, 9.5, 12]) {
        const switches = levelSwitches(radius, preset.lodDistances);
        // Measured in 3D from a camera up to 45 m above the building: the region's hills rise
        // about 22 m (`HILL_METERS`), the chase camera a few meters over that.
        for (const ground of [from - BUILDING_HOLD_MARGIN, from, (from + to) / 2, to]) {
          for (const height of [2, 15, 30, 45]) {
            const spatial = Math.hypot(ground, height);
            const level = placedLevelAt(preset, radius, 3, spatial);
            // The placed model's own switch keeps its level a little past each bound: it shows
            // the same level whichever side it came from.
            expect(levelForDistance(spatial, switches, 3, 0)).toBe(level);
            expect(levelForDistance(spatial, switches, 3, 2)).toBe(level);
            expect(levelForDistance(spatial, switches, 3, level)).toBe(level);
          }
        }
      }
    }
  });

  it('lets a placed model stand aside just past the crossfade start, once the far side is ready', () => {
    const preset = QUALITY_PRESETS.medium;
    const { from } = buildingCrossfade(preset);
    expect(placedModelYields(preset, from + 50, false)).toBe(false);
    expect(placedModelYields(preset, from, true)).toBe(false);
    expect(placedModelYields(preset, from + PLACED_OVERLAP_METERS - 0.01, true)).toBe(false);
    expect(placedModelYields(preset, from + PLACED_OVERLAP_METERS, true)).toBe(true);
  });
});
