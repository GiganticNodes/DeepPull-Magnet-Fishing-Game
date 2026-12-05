import { afterEach, describe, expect, it } from 'vitest';

import { playerState, takeSpawnRequest } from '../../entities/player/player-state.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { keepPlayerOnShoreArrival } from './here-arrival.ts';

describe('arriving at the shore the trip started from', () => {
  afterEach(() => {
    takeSpawnRequest();
    useWorldStore.setState({ hereTrip: undefined, area: 0 });
  });

  it('keeps the player where it stands as the area turns to the lake', () => {
    const stop = keepPlayerOnShoreArrival();
    Object.assign(playerState, { x: 4, y: 1, z: -7, heading: 0.5, onFoot: true });
    useWorldStore.setState({ area: 0, hereTrip: { to: 1, arrivalTime: 100 } });
    useWorldStore.setState({ area: 1, hereTrip: undefined });
    expect(takeSpawnRequest()).toEqual({ x: 4, y: 1, z: -7, heading: 0.5 });
    stop();
  });

  it('leaves other arrivals to the usual spawn', () => {
    const stop = keepPlayerOnShoreArrival();
    useWorldStore.setState({ area: 0, hereTrip: undefined });
    useWorldStore.setState({ area: 1 });
    expect(takeSpawnRequest()).toBeUndefined();
    // A shore trip that ended without the area turning (it failed) asks nothing.
    useWorldStore.setState({ area: 0, hereTrip: { to: 2, arrivalTime: 1 } });
    useWorldStore.setState({ hereTrip: undefined });
    expect(takeSpawnRequest()).toBeUndefined();
    stop();
  });
});
