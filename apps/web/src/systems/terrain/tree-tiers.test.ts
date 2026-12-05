import { describe, expect, it } from 'vitest';

import { QUALITIES, QUALITY_PRESETS } from '../quality.ts';
import {
  DOOR_IN,
  DOOR_OUT,
  DOOR_STEADY,
  MODEL,
  NEAR_BAND_MIN_METERS,
  NEAR_OUT_MAX_METERS,
  NONE,
  PICTURE,
  TREE_FADE_SECONDS,
  TreeStates,
  UNSET,
  doorDraws,
  drawsOf,
  fadeProgress,
  initialTier,
  settledTier,
  treeTierBounds,
  type TreeTier,
} from './tree-tiers.ts';

const MEDIUM = treeTierBounds(QUALITY_PRESETS.medium);

/** The tier a tree shows after walking it through `distances`, one frame each. */
function walk(distances: readonly number[], start: TreeTier = PICTURE): TreeTier[] {
  const tiers: TreeTier[] = [];
  let tier = start;
  for (const distance of distances) {
    tier = settledTier(tier, distance, MEDIUM);
    tiers.push(tier);
  }
  return tiers;
}

describe('tree tiers', () => {
  it('put the swap at shares of the first LOD distance, with a hysteresis band', () => {
    expect(MEDIUM.nearIn).toBeCloseTo(27.5);
    expect(MEDIUM.nearOut).toBeCloseTo(37.5);
    expect(MEDIUM.managed).toBeCloseTo(57.5);
    for (const quality of QUALITIES) {
      const bounds = treeTierBounds(QUALITY_PRESETS[quality]);
      const [first] = QUALITY_PRESETS[quality].lodDistances;
      // Wider than an orbit camera swings a tree's distance.
      expect(bounds.nearOut - bounds.nearIn).toBeGreaterThanOrEqual(NEAR_BAND_MIN_METERS);
      // A model never reaches past the first distance, where the old bands ended it, nor 40 m.
      expect(bounds.nearOut).toBeLessThan(first);
      expect(bounds.nearOut).toBeLessThanOrEqual(NEAR_OUT_MAX_METERS);
      // Room to finish a dissolve while driving away at 30 m/s.
      expect(bounds.managed - bounds.nearOut).toBeGreaterThan(30 * TREE_FADE_SECONDS);
    }
    expect(initialTier(25, MEDIUM)).toBe(MODEL);
    // Inside the hysteresis band a tree seen for the first time stays its picture.
    expect(initialTier(30, MEDIUM)).toBe(PICTURE);
  });

  it('take the model once on the way in and the picture once on the way out', () => {
    const approach = Array.from({ length: 121 }, (_, index) => 250 - index * 2.05);
    const changesOf = (distances: readonly number[], start: TreeTier) => {
      const tiers = walk(distances, start);
      return tiers.flatMap((tier, index) => {
        const before = index === 0 ? start : tiers[index - 1];
        return tier === before
          ? []
          : [{ tier, at: distances[index] ?? 0, before: distances[index - 1] ?? 0 }];
      });
    };
    const inward = changesOf(approach, PICTURE);
    expect(inward.map(({ tier }) => tier)).toEqual([MODEL]);
    // At the first step past its bound.
    expect(inward[0]?.at).toBeLessThan(MEDIUM.nearIn);
    expect(inward[0]?.before).toBeGreaterThanOrEqual(MEDIUM.nearIn);
    const outward = changesOf([...approach].reverse(), MODEL);
    expect(outward.map(({ tier }) => tier)).toEqual([PICTURE]);
    expect(outward[0]?.at).toBeGreaterThan(MEDIUM.nearOut);
    expect(outward[0]?.before).toBeLessThanOrEqual(MEDIUM.nearOut);
  });

  it('never flip while the camera swings a few meters around the bound', () => {
    // A camera orbiting the player while turning, or a player stepping back and forth: a few
    // meters either way of the middle of the 10 m hysteresis band on medium.
    for (const start of [PICTURE, MODEL] as const) {
      const swing = Array.from({ length: 200 }, (_, index) => 32.5 + 4.5 * Math.sin(index * 0.37));
      const tiers = walk(swing, start);
      expect(new Set(tiers), `from ${start}`).toEqual(new Set([start]));
    }
  });

  it('dissolve a change over half a second and end it there', () => {
    const states = new TreeStates(1);
    expect(states.tier[0]).toBe(UNSET);
    // First seen: the tier at once.
    expect(states.step(0, 60, 10, MEDIUM, false)).toBe(true);
    expect(states.tier[0]).toBe(PICTURE);
    expect(states.from[0]).toBe(NONE);
    // Nothing changes while it stays in its band.
    expect(states.step(0, 30, 10.1, MEDIUM, false)).toBe(false);
    // Into the model: a dissolve from the picture.
    expect(states.step(0, 27, 10.2, MEDIUM, false)).toBe(true);
    expect(drawsOf(states, 0)).toMatchObject({ tier: MODEL, from: PICTURE });
    expect(drawsOf(states, 0)?.start).toBeCloseTo(10.2, 5);
    expect(states.step(0, 26.5, 10.5, MEDIUM, false)).toBe(false);
    // Ended after the fade: a refill drops the picture.
    expect(states.step(0, 26, 10.2 + TREE_FADE_SECONDS + 0.01, MEDIUM, false)).toBe(true);
    expect(drawsOf(states, 0)).toMatchObject({ tier: MODEL, from: undefined });
  });

  it('turn a dissolve around where it stands, so no picture jumps in share', () => {
    const states = new TreeStates(1);
    states.step(0, 30, 0, MEDIUM, false);
    states.step(0, 27, 1, MEDIUM, false);
    // 40 % of the way from the picture to the model...
    const at = 1 + 0.4 * TREE_FADE_SECONDS;
    const before = fadeProgress(at, states.start[0] ?? 0, TREE_FADE_SECONDS);
    expect(before).toBeCloseTo(0.4, 5);
    // ...the camera jumps back past the far bound: back to the picture from 60 % model.
    expect(states.step(0, 38, at, MEDIUM, false)).toBe(true);
    const draw = drawsOf(states, 0);
    expect(draw?.tier).toBe(PICTURE);
    expect(draw?.from).toBe(MODEL);
    const after = fadeProgress(at, draw?.start ?? 0, TREE_FADE_SECONDS);
    // The picture had 1 - 0.4 of the door, and keeps it.
    expect(after).toBeCloseTo(1 - before, 5);
  });

  it('set every tree at once after a jump of the camera, and forget those that leave', () => {
    const states = new TreeStates(2);
    states.step(0, 60, 0, MEDIUM, false);
    states.step(1, 20, 0, MEDIUM, false);
    expect([states.tier[0], states.tier[1]]).toEqual([PICTURE, MODEL]);
    expect(states.step(0, 5, 1, MEDIUM, true)).toBe(true);
    expect(drawsOf(states, 0)).toMatchObject({ tier: MODEL, from: undefined });
    expect(states.reset(1)).toBe(true);
    expect(states.reset(1)).toBe(false);
    expect(drawsOf(states, 1)).toBeUndefined();
  });

  it('give the two sides of a dissolve complementary screen doors', () => {
    for (let progress = 0; progress <= 1; progress += 0.125) {
      for (let noise = 0; noise < 1; noise += 1 / 64) {
        const incoming = doorDraws(DOOR_IN, noise, progress);
        const outgoing = doorDraws(DOOR_OUT, noise, progress);
        // Exactly one of the two draws each pixel: no hole, no pixel drawn twice.
        expect(incoming !== outgoing).toBe(true);
        expect(doorDraws(DOOR_STEADY, noise, progress)).toBe(true);
      }
    }
    expect(fadeProgress(5, 5, TREE_FADE_SECONDS)).toBe(0);
    expect(fadeProgress(5 + TREE_FADE_SECONDS, 5, TREE_FADE_SECONDS)).toBe(1);
  });

  it('keep the start times at the precision the graphics card reads them', () => {
    const states = new TreeStates(1);
    states.step(0, 30, 0, MEDIUM, false);
    const now = 12_345.678_9;
    states.step(0, 25, now, MEDIUM, false);
    expect(states.start[0]).toBe(Math.fround(now));
  });
});
