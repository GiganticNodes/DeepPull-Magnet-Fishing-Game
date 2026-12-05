import { describe, expect, it } from 'vitest';

import { GROUND_LAYERS, GROUND_TEXTURES, parseGroundTextures } from './ground-textures.ts';

describe('ground textures', () => {
  it('lists every ground layer the terrain splats', () => {
    for (const layer of GROUND_LAYERS) {
      const info = GROUND_TEXTURES.get(layer);
      expect(info?.albedo).toMatch(/\.ktx2$/);
      expect(info?.normal).toMatch(/\.ktx2$/);
      expect(info?.tileMeters ?? 0).toBeGreaterThan(0);
    }
  });

  it('refuses a list the game cannot read', () => {
    expect(() => parseGroundTextures({})).toThrow();
    expect(() =>
      parseGroundTextures({
        layers: [{ layer: 'moss', tileMeters: 1, mean: [0.1, 0.1, 0.1], albedo: 'a', normal: 'b' }],
      }),
    ).toThrow();
    expect(() =>
      parseGroundTextures({
        layers: [{ layer: 'grass', tileMeters: 1, mean: [0, 0.1, 0.1], albedo: 'a', normal: 'b' }],
      }),
    ).toThrow();
  });
});
