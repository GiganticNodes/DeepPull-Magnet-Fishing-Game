import { describe, expect, it, vi } from 'vitest';

import { AWAITING_ART_SLOTS } from './awaiting-art.ts';
import { noteStandIn, standInsShown, unshippedSlots } from './fallback-report.ts';
import { LOCATION_SLUGS, MODEL_SLOTS, locationAvailable } from './manifest.ts';

describe('the stand-in check', () => {
  it('finds no model slot that resolves to a stand-in: every slot has its shipped file', () => {
    // A slot listed here draws a primitive stand-in in the game. Ship its file instead. The
    // items whose art is still to be made (ADR 0022) are the only exception, and a shipped one
    // must leave the list.
    const unshipped = unshippedSlots();
    expect(unshipped.filter((id) => !AWAITING_ART_SLOTS.has(id))).toEqual([]);
    expect(new Set(unshipped.filter((id) => AWAITING_ART_SLOTS.has(id)))).toEqual(
      AWAITING_ART_SLOTS,
    );
  });

  it('finds every fishing location shipped', () => {
    expect(LOCATION_SLUGS.filter((slug) => !locationAvailable(slug))).toEqual([]);
  });

  it('lists only the slots it is given', () => {
    expect(unshippedSlots([])).toEqual([]);
    expect(unshippedSlots(MODEL_SLOTS.slice(0, 3).map((slot) => slot.id))).toEqual([]);
  });

  it('keeps each slot that rendered without its model once, by reason', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    noteStandIn('bench', 'failed');
    noteStandIn('bench', 'failed');
    expect(standInsShown().get('bench')).toBe('failed');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
