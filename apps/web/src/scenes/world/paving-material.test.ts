import { describe, expect, it } from 'vitest';

import { GROUND_TEXTURES } from '../../assets/ground-textures.ts';
import { PAVING_SETS, PAVING_TEXTURES } from '../../assets/paving-textures.ts';
import { parseHexColor } from '../../engine/math/color.ts';
import { squarePaving } from '../town/town-models.ts';
import { PAVING_KINDS, PAVING_LOOKS, pavingBand } from './paving-look.ts';
import { PAVING_MATERIALS, pavingScanOf, pavingUniforms } from './paving-material.ts';
import { LOT_PAVING_COLORS, LOT_PAVING_KINDS, lotPaving } from './roadside-paving.ts';
import { roadsideLots } from '../../systems/placement/roadside-lots.ts';

describe('paving textures', () => {
  it('lists an albedo and a normal map for every paving set', () => {
    for (const set of PAVING_SETS) {
      const info = PAVING_TEXTURES.get(set);
      expect(info?.albedo).toBe(`paving-${set}-albedo.ktx2`);
      expect(info?.normal).toBe(`paving-${set}-normal.ktx2`);
      // Real world sizes, 1 BU = 1 m.
      expect(info?.tileMeters ?? 0).toBeGreaterThanOrEqual(1);
      expect(info?.tileMeters ?? 0).toBeLessThanOrEqual(4);
    }
  });
});

describe('paving looks and materials', () => {
  it('binds a scanned texture set and a material to every kind', () => {
    for (const kind of PAVING_KINDS) {
      const look = PAVING_LOOKS[kind];
      const info =
        'paving' in look.texture
          ? PAVING_TEXTURES.get(look.texture.paving)
          : GROUND_TEXTURES.get(look.texture.ground);
      expect(info, kind).toBeDefined();
      expect(pavingScanOf(look).tileMeters).toBe(info?.tileMeters);
      expect(PAVING_MATERIALS[kind].name).toBe(`paving-${kind}`);
      expect(() => parseHexColor(look.color)).not.toThrow();
    }
  });

  it('draws every surface of Town and the lots with a textured kind', () => {
    expect(squarePaving().map((piece) => piece.kind)).toEqual([
      'stone',
      'gravel',
      'gravel',
      'gravel',
    ]);
    const kinds = new Set(lotPaving(roadsideLots()).map((piece) => piece.kind));
    for (const kind of kinds) expect(PAVING_KINDS).toContain(kind);
    expect(LOT_PAVING_KINDS).toEqual({
      driveway: 'asphalt',
      path: 'gravel',
      forecourt: 'concrete',
      farmyard: 'earth',
    });
  });

  it('gives the road shoulder at a way in the tone the paving averages to (bug 97)', () => {
    for (const [kind, drawn] of Object.entries(LOT_PAVING_KINDS)) {
      expect(LOT_PAVING_COLORS[kind as keyof typeof LOT_PAVING_COLORS]).toBe(
        PAVING_LOOKS[drawn].color,
      );
    }
  });

  it('keeps the paving matte: no surface shines like plastic', () => {
    for (const kind of PAVING_KINDS) {
      const look = PAVING_LOOKS[kind];
      expect(look.gloss).toBeGreaterThan(0);
      expect(look.gloss).toBeLessThanOrEqual(0.6);
    }
  });

  it('turns a look into uniforms, without normal maps on the low preset', () => {
    for (const kind of PAVING_KINDS) {
      const high = pavingUniforms(kind, 'high');
      const low = pavingUniforms(kind, 'low');
      const look = PAVING_LOOKS[kind];
      expect(high.uPaveTile?.[0]).toBeCloseTo(1 / pavingScanOf(look).tileMeters);
      expect(high.uPaveTile?.[3]).toBe(1);
      expect(low.uPaveTile?.[3]).toBe(0);
      expect(pavingUniforms(kind, 'medium').uPaveTile?.[3]).toBe(1);
      expect(high.uPaveEdge).toEqual([look.ragged, look.fringe, look.kerb / look.band, look.band]);
      for (const value of Object.values(high).flat()) expect(Number.isFinite(value)).toBe(true);
      // The ragged cut never reaches past the band into the inside of a piece.
      expect(look.ragged).toBeLessThan(1);
    }
    // Only the square has kerb stones, and they fit in its band.
    expect(PAVING_LOOKS.stone.kerb).toBeLessThan(PAVING_LOOKS.stone.band);
    expect(PAVING_KINDS.filter((kind) => PAVING_LOOKS[kind].kerb > 0)).toEqual(['stone']);
  });

  it('narrows the edge band on a narrow piece', () => {
    expect(pavingBand('gravel', 10)).toBe(PAVING_LOOKS.gravel.band);
    expect(pavingBand('gravel', 1)).toBeCloseTo(0.4);
    expect(pavingBand('stone', 40)).toBe(PAVING_LOOKS.stone.band);
  });
});
