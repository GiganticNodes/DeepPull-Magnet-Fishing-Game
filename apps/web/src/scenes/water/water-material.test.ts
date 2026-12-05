import { describe, expect, it } from 'vitest';

import { QUALITIES } from '../../systems/quality.ts';
import { SWELL_SCALE, WATER_STYLES, WATER_TIERS } from './water-look.ts';
import { RIPPLE_SLOTS, bandChunks, waterChunks } from './water-material.ts';
import type { WaterEntry } from './water-surfaces.ts';
import { waveOffsets } from './WaterRig.tsx';

function define(source: string, name: string): number {
  const match = new RegExp(`#define ${name} ([0-9]+)`).exec(source);
  return Number(match?.[1]);
}

/** True when the source defines `name` as a feature switch (a name with no value). */
function flag(source: string, name: string): boolean {
  return source.split('\n').some((line) => line.trim() === `#define ${name}`);
}

/** GLSL ES 3 reserved words that a helper's names must not take. */
const RESERVED = ['flat', 'smooth', 'sample', 'filter', 'input', 'output', 'common', 'partition'];

describe('the water shader on each tier', () => {
  it('compiles the tier table into its defines', () => {
    for (const quality of QUALITIES) {
      const tier = WATER_TIERS[quality];
      const source = waterChunks(tier).normalMapPS ?? '';
      expect(define(source, 'WATER_RIPPLES')).toBe(tier.ripples);
      expect(flag(source, 'WATER_SCENE_MAPS')).toBe(tier.sceneMaps);
      expect(flag(source, 'WATER_SSR')).toBe(tier.sceneMaps && tier.reflectionSteps > 0);
      if (tier.sceneMaps) expect(define(source, 'WATER_SSR_STEPS')).toBe(tier.reflectionSteps);
      expect(flag(source, 'WATER_SSR_REFINE_ON')).toBe(tier.sceneMaps && tier.reflectionRefine > 0);
      expect(flag(source, 'WATER_SWELL')).toBe(tier.waveLayers > 2);
      expect(flag(source, 'WATER_RAIN')).toBe(tier.rainLayers > 0);
      expect(flag(source, 'WATER_RAIN_TWO')).toBe(tier.rainLayers > 1);
      expect(tier.ripples).toBeLessThanOrEqual(RIPPLE_SLOTS);
    }
  });

  it('switches features by names alone, as PlayCanvas reads its #if lines', () => {
    // PlayCanvas's preprocessor takes `#if NAME` for "NAME is defined" and compares as strings.
    for (const quality of QUALITIES) {
      for (const source of Object.values(waterChunks(WATER_TIERS[quality]))) {
        const conditions = source.split('\n').filter((line) => /^\s*#if\s/.test(line));
        expect(conditions.filter((line) => !line.includes('FOG'))).toEqual([]);
      }
    }
  });

  it('swaps the same chunks on every tier, the band its own', () => {
    for (const quality of QUALITIES) {
      expect(Object.keys(waterChunks(WATER_TIERS[quality])).sort()).toEqual(
        ['diffusePS', 'endPS', 'glossPS', 'normalMapPS', 'opacityPS'].sort(),
      );
    }
    expect(Object.keys(bandChunks())).toContain('endPS');
    expect(flag(bandChunks().normalMapPS ?? '', 'WATER_SCENE_MAPS')).toBe(true);
  });

  it('balances its braces and avoids reserved words', () => {
    const sources = [
      ...Object.values(waterChunks(WATER_TIERS.high)),
      ...Object.values(bandChunks()),
    ];
    for (const source of sources) {
      expect(source.split('{').length).toBe(source.split('}').length);
      expect(source.split('(').length).toBe(source.split(')').length);
      for (const word of RESERVED)
        expect(source).not.toMatch(new RegExp(`(^|[^A-Za-z0-9_])${word}($|[^A-Za-z0-9_])`));
    }
  });

  it('declares no function in the end chunk, which lands inside main', () => {
    const end = waterChunks(WATER_TIERS.high).endPS ?? '';
    expect(end).not.toMatch(/^\s*(?:vec[234]|float|void)\s+\w+\s*\(/m);
  });
});

describe('the wave offsets', () => {
  const pond = {
    style: WATER_STYLES.pond,
    spec: { basin: { kind: 'round', x: 0, z: 0, radius: 20 } },
  } as unknown as Pick<WaterEntry, 'style' | 'spec'>;
  const river = {
    style: WATER_STYLES.river,
    spec: { basin: { kind: 'channel', x: 0, z: 0, ax: 1, az: 0, halfWidth: 10 } },
  } as unknown as Pick<WaterEntry, 'style' | 'spec'>;

  it('start at zero and stay within one tile', () => {
    const out = new Float32Array(8);
    waveOffsets(river, 0, out);
    expect(Array.from(out)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    waveOffsets(river, 1234.5, out);
    for (const value of out) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('carry a river down its channel faster than the pond drifts', () => {
    const out = new Float32Array(8);
    const small = 0.5;
    waveOffsets(river, small, out);
    // The pattern moves along +X: its offset steps back from 1 along X, and barely across.
    const riverAlong = 1 - (out[0] ?? 0);
    const riverAcross = Math.min(out[1] ?? 0, 1 - (out[1] ?? 0));
    expect(riverAlong * WATER_STYLES.river.waveTiles[0]).toBeCloseTo(
      WATER_STYLES.river.flowSpeed * small,
      3,
    );
    expect(riverAcross).toBeLessThan(riverAlong);
    waveOffsets(pond, small, out);
    const pondMove = Math.hypot(
      Math.min(out[0] ?? 0, 1 - (out[0] ?? 0)),
      Math.min(out[1] ?? 0, 1 - (out[1] ?? 0)),
    );
    expect(pondMove * WATER_STYLES.pond.waveTiles[0]).toBeLessThan(
      riverAlong * WATER_STYLES.river.waveTiles[0],
    );
  });

  it('flow smoothly at 60 and 30 fps: every layer moves a little each frame, never jumps', () => {
    const [tileA, tileB] = WATER_STYLES.river.waveTiles;
    const tiles = [tileA, tileA, tileB, tileB, tileA * SWELL_SCALE, tileA * SWELL_SCALE];
    for (const fps of [60, 30]) {
      const before = new Float32Array(8);
      const after = new Float32Array(8);
      // Long enough for every layer to wrap a few times.
      for (let frame = 0; frame < fps * 120; frame += 1) {
        waveOffsets(river, frame / fps, before);
        waveOffsets(river, (frame + 1) / fps, after);
        for (let at = 0; at < 6; at += 1) {
          const step = Math.abs((after[at] ?? 0) - (before[at] ?? 0));
          // Meters the pattern moved this frame, across a wrap too.
          const meters = Math.min(step, 1 - step) * (tiles[at] ?? 1);
          expect(meters).toBeLessThan((WATER_STYLES.river.flowSpeed * 1.6) / fps);
        }
      }
    }
  });
});
