import { LAKE_IDS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { QUALITIES, QUALITY_PRESETS, shadowCastDistance } from '../quality.ts';
import { lakeSite, roadOf } from '../world-layout.ts';
import { HIDE_MARGIN_METERS, chunksWithin } from './chunks.ts';
import { groundHeight } from './ground.ts';
import { SCATTER_KINDS, SCATTER_STRIDE, scatterChunk, type ScatterKind } from './scatter.ts';
import { treeTierBounds } from './tree-tiers.ts';
import {
  BAND_MARGIN_METERS,
  BAND_REFRESH_METERS,
  FAR_DENSITY_BOOST,
  bandFills,
  fillHolds,
  fullerForest,
  scatterBands,
  type BandModel,
} from './scatter-bands.ts';

const MEDIUM = QUALITY_PRESETS.medium;

const short = (bands: ReturnType<typeof scatterBands>) =>
  bands.map((band) => `${band.model} ${band.from}-${band.to}${band.cast ? ' cast' : ''}`);

describe('scatter bands', () => {
  it('give trees their finest level near and the coarser one to the second distance until their impostor loads', () => {
    // With the impostor loaded the tree layer takes over (`tree-tiers.ts`).
    expect(short(scatterBands('conifer', MEDIUM, 2))).toEqual([
      'fine 0-15 cast',
      'coarse 15-40 cast',
      'coarse 40-150',
    ]);
    // Without its file the placeholder stands in for the asset, and no picture of it exists.
    expect(short(scatterBands('palm', MEDIUM, 0))).toEqual([
      'placeholder 0-40 cast',
      'placeholder 40-150',
    ]);
  });

  it('never draw a tree as a cone or a diamond: no band of any kind or preset is a far stand-in', () => {
    for (const quality of QUALITIES) {
      for (const kind of SCATTER_KINDS) {
        for (const levels of [0, 1, 2]) {
          const models = scatterBands(kind, QUALITY_PRESETS[quality], levels).map(
            (band) => band.model,
          );
          for (const model of models) expect(['fine', 'coarse', 'placeholder']).toContain(model);
        }
      }
    }
  });

  it('fill the far forest fuller than the near one, from where the fog begins', () => {
    const fuller = fullerForest(MEDIUM);
    expect(fuller.density).toBeCloseTo(Math.min(1, MEDIUM.propDensity * FAR_DENSITY_BOOST));
    expect(fuller.density).toBeGreaterThan(MEDIUM.propDensity);
    expect(fuller.from).toBe(MEDIUM.fogNear);
    expect(fuller.width).toBe(MEDIUM.lodDistances[0] * 0.5);
    for (const quality of QUALITIES) {
      expect(fullerForest(QUALITY_PRESETS[quality]).density).toBeLessThanOrEqual(1);
    }
  });

  it('let bushes and small rocks fade to the placeholder and vanish, without shadows', () => {
    expect(short(scatterBands('bush', MEDIUM, 2))).toEqual([
      'fine 0-15',
      'coarse 15-50',
      'placeholder 50-150',
    ]);
    expect(short(scatterBands('rockSmall', MEDIUM, 0))).toEqual(['placeholder 0-150']);
  });

  it('keep large rocks at their coarser level to where the fog begins, then the placeholder', () => {
    expect(short(scatterBands('rockLarge', MEDIUM, 2))).toEqual([
      'fine 0-15 cast',
      'coarse 15-40 cast',
      'coarse 40-150',
      'placeholder 150-Infinity',
    ]);
  });

  it('cast no shadows without a shadow map, and leave no gap between bands on any preset', () => {
    expect(scatterBands('broadleaf', QUALITY_PRESETS.low, 2).some((band) => band.cast)).toBe(false);
    for (const quality of QUALITIES) {
      const preset = QUALITY_PRESETS[quality];
      for (const kind of SCATTER_KINDS) {
        for (const levels of [0, 1, 2]) {
          const bands = scatterBands(kind, preset, levels);
          expect(bands[0]?.from).toBe(0);
          for (let index = 1; index < bands.length; index += 1) {
            expect(bands[index]?.from).toBe(bands[index - 1]?.to);
          }
          for (const band of bands) {
            if (band.cast) expect(band.to).toBeLessThanOrEqual(shadowCastDistance(preset));
            if (levels === 0) expect(['fine', 'coarse']).not.toContain(band.model);
          }
        }
      }
    }
  });

  it('sort each prop into one near band, and switch to the far band exactly where it begins', () => {
    const bands = scatterBands('rockLarge', MEDIUM, 2);
    const fills = bandFills(bands);
    // Every distance belongs to exactly one near band, but the last near band also holds the
    // props just past its end, which the graphics card hands to the placeholders at 150 m.
    for (const distance of [0, 7, 14.9, 15, 39.9, 40, 149.9]) {
      const holding = fills.filter((fill) => fill.holdTo !== Infinity && fillHolds(fill, distance));
      expect(holding, String(distance)).toHaveLength(1);
    }
    const last = fills[2];
    expect(last?.holdTo).toBe(150 + BAND_MARGIN_METERS);
    expect(fills.slice(0, 3).map((fill) => [fill.drawFrom, fill.drawTo])).toEqual([
      [0, 150],
      [0, 150],
      [0, 150],
    ]);
    expect(fills[3]).toEqual({ holdFrom: 0, holdTo: Infinity, drawFrom: 150, drawTo: Infinity });
    // Without a far band nothing needs the graphics card's test.
    expect(bandFills(scatterBands('bush', MEDIUM, 2)).map((fill) => fill.drawTo)).toEqual([
      Infinity,
      Infinity,
      Infinity,
    ]);
  });

  it('keep the region props of a medium frame far under the PRD 19 budget everywhere', () => {
    // The heaviest levels of the region assets (the finest at about 3,900 triangles, the
    // coarser at about 1,200), the largest placeholders, and the impostor's quad.
    const TRIANGLES: Readonly<Record<BandModel | 'impostor', number>> = {
      fine: 3_900,
      coarse: 1_200,
      placeholder: 110,
      impostor: 2,
    };
    const fuller = fullerForest(MEDIUM);
    // Trees: their tier at the far end of the hysteresis, the costliest a tree can show there
    // (`tree-tiers.ts`: the finest level to the first distance), every model copy within the
    // shadow reach drawn twice.
    const tiers = treeTierBounds(MEDIUM);
    const castReach = shadowCastDistance(MEDIUM) + BAND_REFRESH_METERS;
    const treeTriangles = (distance: number): number => {
      const model = distance <= tiers.nearOut ? 'fine' : 'impostor';
      const cast = model !== 'impostor' && distance <= castReach;
      return TRIANGLES[model] * (cast ? 2 : 1);
    };
    const cache = new Map<string, ReturnType<typeof scatterChunk>>();
    const frame = (x: number, z: number): number => {
      let triangles = 0;
      for (const { column, row } of chunksWithin(x, z, MEDIUM.loadRadius + HIDE_MARGIN_METERS)) {
        const key = `${column},${row}`;
        const scatter = cache.get(key) ?? scatterChunk(column, row, groundHeight);
        cache.set(key, scatter);
        for (const kind of SCATTER_KINDS as readonly ScatterKind[]) {
          if (kind === 'broadleaf' || kind === 'conifer' || kind === 'palm') {
            const props = scatter[kind];
            for (let offset = 0; offset < props.length; offset += SCATTER_STRIDE) {
              // The far pictures also draw the fuller forest's extra trees (counted everywhere).
              if ((props[offset + 5] ?? 1) >= fuller.density) continue;
              const distance = Math.hypot((props[offset] ?? 0) - x, (props[offset + 2] ?? 0) - z);
              const extra = (props[offset + 5] ?? 1) >= MEDIUM.propDensity;
              triangles += extra ? TRIANGLES.impostor : treeTriangles(distance);
            }
            continue;
          }
          const bands = scatterBands(kind, MEDIUM, 2);
          const fills = bandFills(bands);
          for (const [index, band] of bands.entries()) {
            const fill = fills[index];
            const props = scatter[kind];
            for (let offset = 0; offset < props.length; offset += SCATTER_STRIDE) {
              if (fill === undefined || (props[offset + 5] ?? 1) >= MEDIUM.propDensity) continue;
              const distance = Math.hypot((props[offset] ?? 0) - x, (props[offset + 2] ?? 0) - z);
              if (!fillHolds(fill, distance)) continue;
              // The shadow pass draws a casting band a second time.
              triangles += TRIANGLES[band.model] * (band.cast ? 2 : 1);
            }
          }
        }
      }
      return triangles;
    };
    let worst = 0;
    for (const lakeId of LAKE_IDS) {
      const site = lakeSite(lakeId);
      worst = Math.max(worst, frame(site.fishingSpot.x, site.fishingSpot.z));
      const road = roadOf(lakeId);
      for (let index = 0; index < road.length; index += 20) {
        const point = road[index];
        if (point !== undefined) worst = Math.max(worst, frame(point.x, point.z));
      }
    }
    // The whole frame may hold 500,000; the scatter leaves room for the locations and terrain.
    expect(worst).toBeLessThan(350_000);
  });
});
