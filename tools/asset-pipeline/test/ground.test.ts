import { describe, expect, it } from 'vitest';

import {
  GROUND_LAYERS,
  PAVING_FILE_PREFIX,
  PAVING_SETS,
  groundToktxArguments,
  halveLevel,
  meanLinearColor,
  mipChain,
  packAlbedoRoughness,
} from '../src/ground/ground-textures.ts';
import type { RgbaImage } from '../src/impostor/png.ts';

function solid(width: number, height: number, rgba: readonly number[]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let at = 0; at < data.length; at += 4) data.set(rgba, at);
  return { width, height, data };
}

describe('ground textures', () => {
  it('lists grass, soil, and rock from CC0 ambientCG scans', () => {
    expect(GROUND_LAYERS.map((layer) => layer.layer)).toEqual(['grass', 'soil', 'rock']);
    for (const layer of GROUND_LAYERS) {
      expect(layer.assetId).toMatch(/^[A-Z][a-z]+\d{3}$/);
      expect(layer.tileMeters).toBeGreaterThan(0);
    }
  });

  it('lists the paving sets from CC0 ambientCG scans, apart from the terrain layers', () => {
    expect(PAVING_SETS.map((set) => set.layer)).toEqual(['stone', 'gravel', 'concrete', 'asphalt']);
    const terrain = new Set(GROUND_LAYERS.map((layer) => layer.assetId));
    for (const set of PAVING_SETS) {
      expect(set.assetId).toMatch(/^[A-Z][A-Za-z]+\d{3}[A-Z]?$/);
      expect(terrain.has(set.assetId)).toBe(false);
      // A repeat between a meter and a few meters: the scans' real sizes, at 1 BU = 1 m.
      expect(set.tileMeters).toBeGreaterThanOrEqual(1);
      expect(set.tileMeters).toBeLessThanOrEqual(4);
    }
    // The paving files share the ground folder under their own prefix.
    expect(PAVING_FILE_PREFIX).toBe('paving-');
  });

  it('packs the roughness into the alpha of the albedo', () => {
    const packed = packAlbedoRoughness(
      solid(2, 2, [10, 20, 30, 255]),
      solid(2, 2, [200, 0, 0, 255]),
    );
    expect([...packed.data.subarray(0, 4)]).toEqual([10, 20, 30, 200]);
    expect(() =>
      packAlbedoRoughness(solid(2, 2, [0, 0, 0, 255]), solid(4, 4, [0, 0, 0, 255])),
    ).toThrow();
  });

  it('takes the mean color in linear light', () => {
    const image: RgbaImage = {
      width: 2,
      height: 1,
      data: new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]),
    };
    expect(meanLinearColor(image)).toEqual([0.5, 0.5, 0.5]);
  });

  it('builds a wrapping mipmap chain down to one texel', () => {
    const levels = mipChain(solid(8, 4, [128, 64, 32, 90]), 'color');
    expect(levels.map((level) => `${level.width}x${level.height}`)).toEqual([
      '8x4',
      '4x2',
      '2x1',
      '1x1',
    ]);
    // A solid image keeps its color at every level.
    expect([...(levels.at(-1)?.data ?? [])]).toEqual([128, 64, 32, 90]);
    // Normals are averaged as vectors and made unit again.
    const normal: RgbaImage = {
      width: 2,
      height: 1,
      data: new Uint8Array([200, 128, 230, 255, 56, 128, 230, 255]),
    };
    const half = halveLevel(normal, 'normal');
    expect(half.data[2]).toBeGreaterThan(250);
  });

  it('encodes its own levels with the pipeline encoders', () => {
    const args = groundToktxArguments('color', 'out.ktx2', ['a.png', 'b.png']);
    expect(args.slice(0, 2)).toEqual(['--t2', '--mipmap']);
    expect(args).toContain('etc1s');
    expect(args.slice(-3)).toEqual(['out.ktx2', 'a.png', 'b.png']);
    expect(groundToktxArguments('data', 'n.ktx2', ['n.png'])).toContain('uastc');
  });
});
