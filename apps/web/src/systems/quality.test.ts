import { describe, expect, it } from 'vitest';

import {
  DPR_STEPS,
  QUALITIES,
  QUALITY_PRESETS,
  declineBudget,
  dprFloor,
  dprOf,
  guessQuality,
  inclineBudget,
  isQuality,
  lowerOf,
  withinFloor,
  type RenderBudget,
} from './quality.ts';

describe('quality presets', () => {
  it('grow richer from low to high', () => {
    const [low, medium, high] = QUALITIES.map((quality) => QUALITY_PRESETS[quality]);
    if (low === undefined || medium === undefined || high === undefined) throw new Error();
    expect(low.shadowMapSize).toBe(0);
    expect(medium.shadowMapSize).toBe(1024);
    expect(high.shadowMapSize).toBe(2048);
    for (const [cheap, rich] of [
      [low, medium],
      [medium, high],
    ] as const) {
      expect(rich.loadRadius).toBeGreaterThan(cheap.loadRadius);
      expect(rich.propDensity).toBeGreaterThan(cheap.propDensity);
      expect(rich.lodDistances[0]).toBeGreaterThan(cheap.lodDistances[0]);
      expect(rich.environmentResolution).toBeGreaterThan(cheap.environmentResolution);
    }
  });

  it('start the fog well inside the load radius', () => {
    for (const quality of QUALITIES) {
      const preset = QUALITY_PRESETS[quality];
      expect(preset.fogNear).toBeLessThan(preset.loadRadius / 2);
    }
  });

  it('recognize their names only', () => {
    expect(isQuality('medium')).toBe(true);
    expect(isQuality('ultra')).toBe(false);
    expect(isQuality(undefined)).toBe(false);
    expect(lowerOf('high', 'low')).toBe('low');
    expect(lowerOf('medium', 'high')).toBe('medium');
  });
});

describe('guessQuality', () => {
  it('keeps phones and tablets at low or medium', () => {
    expect(guessQuality({ cores: 4, memoryGb: undefined, coarsePointer: true })).toBe('low');
    expect(guessQuality({ cores: 8, memoryGb: 3, coarsePointer: true })).toBe('low');
    expect(guessQuality({ cores: 8, memoryGb: 8, coarsePointer: true })).toBe('medium');
    expect(guessQuality({ cores: 16, memoryGb: undefined, coarsePointer: true })).toBe('medium');
  });

  it('gives desktops medium unless they are clearly strong or weak', () => {
    expect(guessQuality({ cores: undefined, memoryGb: undefined, coarsePointer: false })).toBe(
      'medium',
    );
    expect(guessQuality({ cores: 8, memoryGb: 8, coarsePointer: false })).toBe('medium');
    expect(guessQuality({ cores: 16, memoryGb: 8, coarsePointer: false })).toBe('high');
    expect(guessQuality({ cores: 16, memoryGb: undefined, coarsePointer: false })).toBe('high');
    expect(guessQuality({ cores: 16, memoryGb: 4, coarsePointer: false })).toBe('medium');
    expect(guessQuality({ cores: 2, memoryGb: undefined, coarsePointer: false })).toBe('low');
  });
});

describe('render budget', () => {
  const sharpest: RenderBudget = { dprStep: 0, quality: 'high' };

  it('never renders sharper than the screen', () => {
    expect(dprOf(0, 3)).toBe(DPR_STEPS[0]);
    expect(dprOf(0, 1)).toBe(1);
    expect(dprOf(1, 1.25)).toBe(1.25);
    expect(dprOf(99, 2)).toBe(1);
  });

  it('lowers the preset first and the pixel ratio last, never below the floor', () => {
    let budget = sharpest;
    const seen: string[] = [];
    for (let step = 0; step < 6; step += 1) {
      budget = declineBudget(budget, 2);
      seen.push(`${dprOf(budget.dprStep, 2)}:${budget.quality}`);
    }
    // A ratio 2 screen may go from 1.75 to 1.5 (86 percent), never to 1.25 or 1.
    expect(seen).toEqual(['1.75:medium', '1.75:low', '1.5:low', '1.5:low', '1.5:low', '1.5:low']);
  });

  it('keeps the screen ratio on screens of ratio 1.5 and less', () => {
    for (const screen of [1, 1.25, 1.5]) {
      let budget: RenderBudget = { dprStep: 0, quality: 'high' };
      for (let step = 0; step < 6; step += 1) budget = declineBudget(budget, screen);
      expect(budget.quality).toBe('low');
      expect(dprOf(budget.dprStep, screen)).toBe(screen);
      expect(dprFloor(screen)).toBeGreaterThanOrEqual(1);
    }
    expect(dprFloor(2)).toBeCloseTo(1.4875);
  });

  it('recovers in the reverse order, never above the setting', () => {
    let budget: RenderBudget = { dprStep: 1, quality: 'low' };
    const seen: string[] = [];
    for (let step = 0; step < 5; step += 1) {
      budget = inclineBudget(budget, 'medium', 2);
      seen.push(`${dprOf(budget.dprStep, 2)}:${budget.quality}`);
    }
    expect(seen).toEqual(['1.75:low', '1.75:medium', '1.75:medium', '1.75:medium', '1.75:medium']);
    expect(inclineBudget({ dprStep: 0, quality: 'high' }, 'low', 2)).toEqual({
      dprStep: 0,
      quality: 'high',
    });
  });

  it('lifts a pixel ratio below the floor back to the sharpest', () => {
    const blurred: RenderBudget = { dprStep: 3, quality: 'medium' };
    expect(withinFloor(blurred, 1.25)).toEqual({ dprStep: 0, quality: 'medium' });
    const fine: RenderBudget = { dprStep: 1, quality: 'low' };
    expect(withinFloor(fine, 2)).toBe(fine);
  });
});
