import { MIN_CAST_INTERVAL_SECONDS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { markerTone, throwBlocker, type ThrowFacts } from './throw-check.ts';

const SHORE_CELL = 0;
const MID_CELL = 2 * 12 + 2;
const DEEP_CELL = 5 * 12 + 5;
const FAR_BANK = 5 * 12 + 11;
/** The middle of the west bank, (0, 5): where the angler stands. */
const WEST_BANK = 5 * 12;

function facts(overrides: Partial<ThrowFacts> = {}): ThrowFacts {
  return {
    angler: { vehicleClass: 1, cableLevel: 1, magnetLevel: [1, 0, 0, 0], lastCastAt: 0n },
    cell: SHORE_CELL,
    anchor: SHORE_CELL,
    tool: 1,
    now: 10_000,
    busy: false,
    ...overrides,
  };
}

describe('the throw check before a throw', () => {
  it('lets a clear throw go', () => {
    expect(throwBlocker(facts())).toBeUndefined();
    expect(markerTone(undefined)).toBe('clear');
  });

  it('stops a throw without a magnet that works here, and off the grid', () => {
    expect(throwBlocker(facts({ tool: undefined }))).toEqual({ kind: 'noTool' });
    expect(throwBlocker(facts({ cell: undefined }))).toEqual({ kind: 'offGrid' });
    // Until the rig names the shore cell the angler stands at, nothing can be thrown.
    expect(throwBlocker(facts({ anchor: undefined }))).toEqual({ kind: 'offGrid' });
    expect(markerTone({ kind: 'noTool' })).toBe('blocked');
    expect(markerTone({ kind: 'offGrid' })).toBe('blocked');
  });

  it('stops a throw past the cable reach from where the angler stands (ADR 0016)', () => {
    expect(throwBlocker(facts({ cell: MID_CELL }))).toBeUndefined();
    expect(throwBlocker(facts({ cell: FAR_BANK, anchor: WEST_BANK }))).toEqual({
      kind: 'reach',
      needed: 3,
    });
    expect(throwBlocker(facts({ cell: DEEP_CELL, anchor: WEST_BANK }))).toEqual({
      kind: 'reach',
      needed: 2,
    });
    const longCable = facts({
      cell: FAR_BANK,
      anchor: WEST_BANK,
      angler: { ...facts().angler, cableLevel: 3 },
    });
    expect(throwBlocker(longCable)).toBeUndefined();
    expect(markerTone({ kind: 'reach', needed: 2 })).toBe('blocked');
  });

  it('lets a throw go at the cell of the last cast once the line settled (ADR 0015)', () => {
    const lastCastAt = 10_000 - MIN_CAST_INTERVAL_SECONDS[0];
    const angler = { ...facts().angler, lastCastAt: BigInt(lastCastAt) };
    expect(throwBlocker(facts({ angler, cell: SHORE_CELL }))).toBeUndefined();
  });

  it('waits out the interval between two casts of the tool', () => {
    const angler = { ...facts().angler, lastCastAt: 9_995n };
    const blocker = throwBlocker(facts({ angler }));
    expect(blocker).toEqual({ kind: 'interval', readyAt: 9_995 + MIN_CAST_INTERVAL_SECONDS[0] });
    expect(markerTone(blocker)).toBe('wait');
  });

  it('checks the rules in the contract order, and a running action last', () => {
    const angler = { ...facts().angler, lastCastAt: 9_995n };
    expect(
      throwBlocker(facts({ angler, cell: FAR_BANK, anchor: WEST_BANK, busy: true }))?.kind,
    ).toBe('reach');
    expect(throwBlocker(facts({ angler, busy: true }))?.kind).toBe('interval');
    expect(throwBlocker(facts({ busy: true }))).toEqual({ kind: 'busy' });
    expect(markerTone({ kind: 'busy' })).toBe('wait');
  });
});
