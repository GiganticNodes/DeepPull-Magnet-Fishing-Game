import { describe, expect, it } from 'vitest';

import { GROUND_TEXTURES } from '../../assets/ground-textures.ts';
import { PAVING_TEXTURES } from '../../assets/paving-textures.ts';
import { ROAD_DETAIL_CODES, type RoadDetail } from '../../systems/terrain/road-mesh.ts';
import { SOAKED, wetGloss } from '../sky/wet-surfaces.ts';
import {
  DRY_GLOSS_SCALE,
  ROAD_LANES,
  ROAD_SCANS,
  ROAD_SCAN_LOOKS,
  ROAD_WET,
  detailWeights,
  roadScanOf,
  roadUniforms,
  roadWetLook,
  roadWetness,
} from './road-look.ts';
import { ROAD_DIFFUSE_CHUNK, ROAD_MATERIAL, ROAD_SURFACE_SEMANTIC } from './road-material.ts';

describe('road material binding', () => {
  it('binds every scanned detail of the road to a shipped texture set', () => {
    const details = Object.keys(ROAD_DETAIL_CODES) as RoadDetail[];
    expect([...ROAD_SCANS].sort()).toEqual(details.filter((detail) => detail !== 'plank').sort());
    for (const scan of ROAD_SCANS) {
      const texture = ROAD_SCAN_LOOKS[scan].texture;
      const info =
        'paving' in texture
          ? PAVING_TEXTURES.get(texture.paving)
          : GROUND_TEXTURES.get(texture.ground);
      expect(info, scan).toBeDefined();
      expect(roadScanOf(scan).tileMeters).toBeCloseTo(
        (info?.tileMeters ?? 0) * ROAD_SCAN_LOOKS[scan].scale,
      );
    }
    // The carriageway draws the asphalt scan, the shoulders the gravel, the track the soil.
    expect(ROAD_SCAN_LOOKS.asphalt.texture).toEqual({ paving: 'asphalt' });
    expect(ROAD_SCAN_LOOKS.gravel.texture).toEqual({ paving: 'gravel' });
    expect(ROAD_SCAN_LOOKS.soil.texture).toEqual({ ground: 'soil' });
    expect(ROAD_MATERIAL.name).toBe('road');
    expect(ROAD_SURFACE_SEMANTIC).toBe('TEXCOORD5');
  });

  it('declares every uniform it is given, and skips the normal maps on the low preset', () => {
    const high = roadUniforms('high');
    const low = roadUniforms('low');
    for (const [name, value] of Object.entries(high)) {
      expect(ROAD_DIFFUSE_CHUNK, name).toMatch(new RegExp(`uniform vec[34] ${name};`));
      for (const number of value) expect(Number.isFinite(number), name).toBe(true);
    }
    expect(high.uRoadMode?.[0]).toBe(1);
    expect(low.uRoadMode?.[0]).toBe(0);
    expect(roadUniforms('medium').uRoadMode?.[0]).toBe(1);
    expect(high.uRoadAsphaltScan?.[0]).toBeCloseTo(1 / roadScanOf('asphalt').tileMeters);
  });

  it('lays the tire tracks inside the lanes', () => {
    const { halfWidth, laneCenter, halfGauge } = ROAD_LANES;
    expect(laneCenter - halfGauge).toBeGreaterThan(0.3);
    expect(laneCenter + halfGauge).toBeLessThan(halfWidth - 0.3);
  });
});

describe('wet road', () => {
  it('reads the soak back from the gloss the rain gives the material', () => {
    expect(roadWetness(ROAD_WET.dryGloss)).toBe(0);
    expect(roadWetness(SOAKED.road.gloss)).toBe(1);
    // `wet-surfaces.ts` moves the gloss linearly: the wetness read back is the rain's.
    for (const wetness of [0, 0.25, 0.5, 0.75, 1]) {
      expect(roadWetness(wetGloss('road', ROAD_WET.dryGloss, false, wetness))).toBeCloseTo(
        wetness,
        6,
      );
    }
  });

  it('keeps the dry look, matte, until the rain', () => {
    for (const detail of [0, 1, 2, 3]) {
      const look = roadWetLook(0.85, 0, 1, detail);
      expect(look.roughness).toBe(0.85);
      expect(look.gloss).toBeCloseTo(0.15 * DRY_GLOSS_SCALE);
    }
  });

  it('gets glossier as it soaks, most where water stands', () => {
    const asphalt = ROAD_DETAIL_CODES.asphalt;
    let previous = roadWetLook(0.85, 0, 0, asphalt).gloss;
    for (const wetness of [0.2, 0.4, 0.6, 0.8, 1]) {
      const gloss = roadWetLook(0.85, wetness, 0, asphalt).gloss;
      expect(gloss).toBeGreaterThan(previous);
      previous = gloss;
    }
    const open = roadWetLook(0.85, 1, 0, asphalt);
    const standing = roadWetLook(0.85, 1, 1, asphalt);
    expect(open.roughness).toBeCloseTo(0.85 + (ROAD_WET.film - 0.85) * 0.65);
    expect(standing.roughness).toBeCloseTo(ROAD_WET.standing);
    expect(standing.gloss).toBeGreaterThan(open.gloss);
    // Water never makes a smooth surface rougher.
    expect(roadWetLook(0.05, 1, 1, asphalt).roughness).toBeLessThanOrEqual(0.05);
  });

  it('keeps gravel, soil, and planks rougher than wet asphalt', () => {
    const asphalt = roadWetLook(0.9, 1, 0.5, ROAD_DETAIL_CODES.asphalt).roughness;
    for (const detail of ['gravel', 'soil', 'plank'] as const) {
      const look = roadWetLook(0.9, 1, 0.5, ROAD_DETAIL_CODES[detail]);
      expect(look.roughness, detail).toBeGreaterThan(asphalt);
      expect(look.roughness, detail).toBeGreaterThanOrEqual(ROAD_WET.plank * 0.9);
    }
  });

  it('splits a detail code into shares that add up to one', () => {
    for (let code = 0; code <= 3; code += 0.125) {
      const weights = detailWeights(code);
      const sum = weights.asphalt + weights.gravel + weights.soil + weights.plank;
      expect(sum, String(code)).toBeCloseTo(1);
    }
    expect(detailWeights(0.5)).toEqual({ asphalt: 0.5, gravel: 0.5, soil: 0, plank: 0 });
  });
});
