import { afterEach, describe, expect, it } from 'vitest';

import { fishingFigureClip } from './figure-clip.ts';
import { fishingLive, resetFishing, useFishingStore } from './fishing-store.ts';
import { releaseSeconds } from './throw-motion.ts';

describe('the angler clip while fishing', () => {
  afterEach(() => {
    resetFishing();
    fishingLive.charging = false;
  });

  it('is none while the player does not fish', () => {
    expect(fishingFigureClip(0)).toBeUndefined();
  });

  it('holds the magnet ready, and follows the cast once thrown', () => {
    useFishingStore.getState().enter(1, 0);
    expect(fishingFigureClip(0)).toBe('fish_ready');
    fishingLive.charging = true;
    expect(fishingFigureClip(0)).toBe('fish_ready');
    useFishingStore.getState().setCast({
      lakeId: 1,
      cell: 13,
      landing: { x: 0, z: 10 },
      startedAt: 0,
      distance: 10,
      tool: 2,
      phase: 'preparing',
      reached: { preparing: 0 },
      view: undefined,
      failure: undefined,
    });
    // The throw keeps the ready stance (the swing is laid over it), and the rope pays out as
    // soon as the magnet leaves the hand.
    expect(fishingFigureClip(100)).toBe('fish_ready');
    expect(fishingFigureClip(releaseSeconds(10) * 1_000 + 50)).toBe('fish_payout');
    expect(fishingFigureClip(60_000)).toBe('fish_payout');
  });
});
