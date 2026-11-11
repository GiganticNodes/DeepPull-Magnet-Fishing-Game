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
