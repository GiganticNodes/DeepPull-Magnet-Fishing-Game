import { CELL_COOLDOWN_SECONDS, MIN_CAST_INTERVAL_SECONDS, ZONES } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { markerTone, throwBlocker, type ThrowFacts } from './throw-check.ts';

const SHORE_CELL = 0;
const MID_CELL = 2 * 12 + 2;
const DEEP_CELL = 5 * 12 + 5;

function facts(overrides: Partial<ThrowFacts> = {}): ThrowFacts {
  return {
    angler: { vehicleClass: 1, cableLevel: 1, magnetLevel: [1, 0, 0, 0], lastCastAt: 0n },
    cell: SHORE_CELL,
    tool: 1,
    cellLastCastAt: undefined,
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
    expect(markerTone({ kind: 'noTool' })).toBe('blocked');
    expect(markerTone({ kind: 'offGrid' })).toBe('blocked');
  });

  it('stops a throw at a zone the cable does not reach', () => {
    expect(throwBlocker(facts({ cell: MID_CELL }))).toEqual({ kind: 'cable', zone: ZONES[1] });
    expect(throwBlocker(facts({ cell: DEEP_CELL }))).toEqual({ kind: 'cable', zone: ZONES[2] });
    const longCable = facts({ cell: DEEP_CELL, angler: { ...facts().angler, cableLevel: 3 } });
    expect(throwBlocker(longCable)).toBeUndefined();
    expect(markerTone({ kind: 'cable', zone: ZONES[2] })).toBe('blocked');
  });

  it('waits on a murky cell until its cooldown is over', () => {
    const lastCastAt = 10_000 - 60;
    const blocker = throwBlocker(facts({ cellLastCastAt: lastCastAt }));
    expect(blocker).toEqual({ kind: 'cooldown', readyAt: lastCastAt + CELL_COOLDOWN_SECONDS });
    expect(markerTone(blocker)).toBe('wait');
    expect(throwBlocker(facts({ cellLastCastAt: 10_000 - CELL_COOLDOWN_SECONDS }))).toBeUndefined();
  });

  it('waits out the interval between two casts of the tool', () => {
    const angler = { ...facts().angler, lastCastAt: 9_995n };
    const blocker = throwBlocker(facts({ angler }));
    expect(blocker).toEqual({ kind: 'interval', readyAt: 9_995 + MIN_CAST_INTERVAL_SECONDS[0] });
    expect(markerTone(blocker)).toBe('wait');
  });

  it('checks the rules in the contract order, and a running action last', () => {
    const angler = { ...facts().angler, lastCastAt: 9_995n };
    expect(throwBlocker(facts({ angler, cell: MID_CELL, busy: true }))?.kind).toBe('cable');
    expect(throwBlocker(facts({ angler, cellLastCastAt: 9_990 }))?.kind).toBe('cooldown');
    expect(throwBlocker(facts({ busy: true }))).toEqual({ kind: 'busy' });
    expect(markerTone({ kind: 'busy' })).toBe('wait');
  });
});
