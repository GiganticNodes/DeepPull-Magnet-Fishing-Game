import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { useActivityStore } from '../state/activity-store.ts';
import { useWorldStore } from '../state/world-store.ts';
import { tripMoved, useTripSettle } from './trip-settle.ts';

beforeEach(() => {
  useActivityStore.setState({ activities: [] });
  useWorldStore.getState().reset();
});

describe('tripMoved', () => {
  it('is true only for a later trip', () => {
    const first = { location: 0 as const, arrivalTime: 100 };
    expect(tripMoved(undefined, first)).toBe(false);
    expect(tripMoved(first, first)).toBe(false);
    expect(tripMoved(first, { location: 2, arrivalTime: 160 })).toBe(true);
  });
});

describe('useTripSettle', () => {
  it('clears a travel chip left pending once the chain shows the trip', () => {
    renderHook(() => {
      useTripSettle();
    });
    const facts = (location: 0 | 2, arrivalTime: number) => ({
      location,
      vehicleClass: 1 as const,
      arrivalTime,
      now: 50,
      observedAt: 50,
    });
    useWorldStore.getState().sync(facts(0, 40), undefined, 0);
    useActivityStore.getState().report('trip', { action: 'travel', phase: 'pending' }, 1_000);
    useActivityStore.getState().report('cast', { action: 'cast', phase: 'pending' }, 1_000);
    useWorldStore.getState().sync(facts(2, 120), undefined, 0);
    const byId = new Map(useActivityStore.getState().activities.map((entry) => [entry.id, entry]));
    expect(byId.get('trip')?.phase).toBe('done');
    // Only trips: a cast on its way keeps its chip.
    expect(byId.get('cast')?.phase).toBe('pending');
    // A late word of the same trip's machine does not bring the stale chip back.
    useActivityStore.getState().report('trip', { action: 'travel', phase: 'confirmed' }, 2_000);
    expect(useActivityStore.getState().activities.find((entry) => entry.id === 'trip')?.phase).toBe(
      'done',
    );
  });
});
