import { Color, StandardMaterial } from 'playcanvas';
import { afterEach, describe, expect, it } from 'vitest';

import {
  SOAKED,
  currentWetness,
  registerWetSurface,
  setWetness,
  wetAlbedo,
  wetGloss,
} from './wet-surfaces.ts';

function asphalt(): StandardMaterial {
  const material = new StandardMaterial();
  material.diffuse = new Color(0.5, 0.5, 0.5);
  material.gloss = 0.08;
  return material;
}

afterEach(() => {
  setWetness(0);
});

describe('the look of a wet surface', () => {
  it('is dry at 0 and soaked at 1', () => {
    expect(wetAlbedo('road', 0)).toBe(1);
    expect(wetAlbedo('road', 1)).toBeCloseTo(SOAKED.road.albedo);
    expect(wetGloss('road', 0.08, false, 0)).toBeCloseTo(0.08);
    expect(wetGloss('road', 0.08, false, 1)).toBeCloseTo(SOAKED.road.gloss);
  });

  it('darkens and shines asphalt more than grass', () => {
    expect(wetAlbedo('road', 1)).toBeLessThan(wetAlbedo('ground', 1));
    expect(wetGloss('road', 0.05, false, 1)).toBeGreaterThan(wetGloss('ground', 0.05, false, 1));
  });

  it('lowers the roughness of a glTF material, whose gloss value is inverted', () => {
    expect(wetGloss('ground', 1, true, 1)).toBeCloseTo(1 - SOAKED.ground.gloss);
    expect(wetGloss('ground', 1, true, 0.5)).toBeLessThan(1);
  });

  it('never makes a surface duller than it was dry', () => {
    expect(wetGloss('ground', 0.9, false, 1)).toBe(0.9);
    expect(wetGloss('ground', 0.1, true, 1)).toBe(0.1);
  });
});

describe('the wet surfaces', () => {
  it('move with the wetness and get their dry look back', () => {
    const material = asphalt();
    const release = registerWetSurface(material, 'road');
    setWetness(1);
    expect(currentWetness()).toBe(1);
    expect(material.diffuse.r).toBeCloseTo(0.5 * SOAKED.road.albedo);
    expect(material.gloss).toBeCloseTo(SOAKED.road.gloss);
    setWetness(0);
    expect(material.diffuse.r).toBeCloseTo(0.5);
    expect(material.gloss).toBeCloseTo(0.08);
    setWetness(0.6);
    release();
    expect(material.diffuse.r).toBeCloseTo(0.5);
    expect(material.gloss).toBeCloseTo(0.08);
  });

  it('take on the wetness of the moment they are registered', () => {
    setWetness(1);
    const material = asphalt();
    const release = registerWetSurface(material, 'road');
    expect(material.gloss).toBeCloseTo(SOAKED.road.gloss);
    release();
  });

  it('skip changes too small to see, but always reach dry', () => {
    const material = asphalt();
    const release = registerWetSurface(material, 'road');
    setWetness(0.5);
    const gloss = material.gloss;
    setWetness(0.503);
    expect(material.gloss).toBe(gloss);
    setWetness(0.004);
    setWetness(0);
    expect(material.gloss).toBeCloseTo(0.08);
    release();
  });
});
