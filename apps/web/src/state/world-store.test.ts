import { travelSeconds } from '@deeppull/game-data';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingsStore } from './settings-store.ts';
import { useWorldStore, worldChainTime } from './world-store.ts';

/** The chain clock runs this far ahead of the browser in these tests. */
const OFFSET = 7;
const NOW_MS = 1_700_000_000_000;
const LOCAL = NOW_MS / 1_000;

function chainFacts(location: 0 | 1 | 2 | 3 | 4, arrivalTime: number, now: number) {
  return { location, vehicleClass: 2 as const, arrivalTime, now, observedAt: now };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW_MS);
  useSettingsStore.getState().setQuality('high');
  useWorldStore.getState().reset();
  useWorldStore.getState().setArrivalGate('chain');
  useWorldStore.getState().setQuality('high');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('world store', () => {
  it('follows the chain: place, vehicle, and clock offset', () => {
    useWorldStore.getState().sync(chainFacts(3, LOCAL, LOCAL + OFFSET), undefined, OFFSET);
    const state = useWorldStore.getState();
    expect(state.area).toBe(3);
    expect(state.mode).toBe('onFoot');
    expect(state.vehicleClass).toBe(2);
    expect(state.chainOffset).toBe(OFFSET);
    expect(worldChainTime(NOW_MS + 500)).toBeCloseTo(LOCAL + OFFSET + 0.5, 6);
  });

  it('does not notify subscribers when a look at the chain changes nothing', () => {
    const now = LOCAL + OFFSET;
    useWorldStore.getState().sync(chainFacts(0, LOCAL, now), undefined, OFFSET);
    const listener = vi.fn();
    const unsubscribe = useWorldStore.subscribe(listener);
    useWorldStore.getState().sync(chainFacts(0, LOCAL, now), undefined, OFFSET);
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('holds the arrival for the vehicle when the driving system asks for it', () => {
    const start = LOCAL + OFFSET;
    useWorldStore.getState().sync(chainFacts(0, LOCAL, start), undefined, OFFSET);
    useWorldStore.getState().setArrivalGate('vehicle');
    const arrival = start + 1 + travelSeconds(0, 1);
    useWorldStore.getState().sync(chainFacts(1, arrival, start + 2), undefined, OFFSET);
    expect(useWorldStore.getState().area).toBe('road');
    expect(useWorldStore.getState().mode).toBe('driving');

    useWorldStore.getState().sync(chainFacts(1, arrival, arrival + 10), undefined, OFFSET);
    expect(useWorldStore.getState().area).toBe('road');
    useWorldStore.getState().reachDestination();
    expect(useWorldStore.getState().trip?.reached).toBe(true);
    useWorldStore.getState().sync(chainFacts(1, arrival, arrival + 11), undefined, OFFSET);
    expect(useWorldStore.getState().area).toBe(1);
    expect(useWorldStore.getState().mode).toBe('onFoot');
    expect(useWorldStore.getState().trip).toBeUndefined();
  });

  it('renders below the setting while frames drop, never above it', () => {
    useWorldStore.getState().setQuality('low');
    expect(useWorldStore.getState().quality).toBe('low');
    useSettingsStore.getState().setQuality('medium');
    expect(useWorldStore.getState().quality).toBe('medium');
    useWorldStore.getState().setQuality('high');
    expect(useWorldStore.getState().quality).toBe('medium');
  });

  it('forgets the player on reset but keeps the render settings', () => {
    useWorldStore.getState().sync(chainFacts(4, LOCAL, LOCAL + OFFSET), undefined, OFFSET);
    useWorldStore.getState().setFocus('fishing');
    useWorldStore.getState().setQuality('low');
    useWorldStore.getState().reset();
    const state = useWorldStore.getState();
    expect(state.area).toBe(0);
    expect(state.settled).toBeUndefined();
    expect(state.focus).toBe('free');
    expect(state.quality).toBe('low');
  });
});

describe('the vehicle and a trip on its way (New C)', () => {
  const arrival = LOCAL + 100;

  it('keeps the player where it is through a sent, mined, and stale read here trip', () => {
    const store = useWorldStore.getState();
    store.sync(chainFacts(0, LOCAL - 50, LOCAL), undefined, 0);
    store.setMode('driving');
    store.setHereRequest(1, 'road');
    const seen: string[] = [];
    const stop = useWorldStore.subscribe((state) => {
      seen.push(`${state.mode}:${String(state.area)}`);
    });
    // Still pending: the profile shows Town.
    useWorldStore.getState().sync(chainFacts(0, LOCAL - 50, LOCAL + 1), undefined, 0);
    // Mined: the world notes it, the request is used up.
    useWorldStore.getState().sync(chainFacts(1, arrival, LOCAL + 2), undefined, 0);
    expect(useWorldStore.getState().hereTrip).toEqual({ to: 1, arrivalTime: arrival });
    expect(useWorldStore.getState().hereRequest).toBeUndefined();
    // A load balanced node a block behind answers the next read.
    useWorldStore.getState().sync(chainFacts(0, LOCAL - 50, LOCAL + 3), undefined, 0);
    useWorldStore.getState().sync(chainFacts(1, arrival, LOCAL + 4), undefined, 0);
    stop();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((entry) => entry === 'driving:0')).toBe(true);
    expect(useWorldStore.getState()).toMatchObject({ mode: 'driving', area: 0, trip: undefined });
  });

  it('uses up the request of a here trip first seen after its arrival', () => {
    const store = useWorldStore.getState();
    store.sync(chainFacts(0, LOCAL - 50, LOCAL), undefined, 0);
    store.setHereRequest(1);
    useWorldStore.getState().sync(chainFacts(1, LOCAL + 10, LOCAL + 20), undefined, 0);
    expect(useWorldStore.getState()).toMatchObject({ mode: 'onFoot', area: 1, trip: undefined });
    // The request does not linger and block fishing at the lake (`tripPending`).
    expect(useWorldStore.getState().hereRequest).toBeUndefined();
  });
});
