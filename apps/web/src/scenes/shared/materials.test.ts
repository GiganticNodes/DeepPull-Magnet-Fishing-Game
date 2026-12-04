import { NullGraphicsDevice } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { VERTEX_COLOR_MATERIAL, WORLD_COLORS, flatMaterial } from './materials.ts';

describe('placeholder materials', () => {
  it('give every graphics device its own copy with the same look', () => {
    const world = new NullGraphicsDevice({ width: 1, height: 1 });
    const lake = new NullGraphicsDevice({ width: 1, height: 1 });
    const a = VERTEX_COLOR_MATERIAL.get(world);
    const b = VERTEX_COLOR_MATERIAL.get(lake);
    expect(a).not.toBe(b);
    for (const material of [a, b]) {
      expect(material.diffuseVertexColor).toBe(true);
      expect(material.flatShading).toBe(true);
      expect(material.useMetalness).toBe(true);
      expect(material.metalness).toBe(0);
      expect(material.gloss).toBeCloseTo(0.05);
    }
  });

  it('share one recipe per color, with the color in sRGB as three took it', () => {
    const device = new NullGraphicsDevice({ width: 1, height: 1 });
    expect(flatMaterial(WORLD_COLORS.water)).toBe(flatMaterial(WORLD_COLORS.water));
    const water = flatMaterial(WORLD_COLORS.water).get(device);
    expect(water.diffuse.toString(false)).toBe(WORLD_COLORS.water);
    expect(water.diffuseVertexColor).toBe(false);
  });
});
