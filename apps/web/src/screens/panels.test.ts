import { describe, expect, it } from 'vitest';

import { availablePanels, mapTripsClosed, placePanels, toggledPanel } from './panels.ts';

describe('placePanels', () => {
  it('offers the counters in Town and fishing at a lake', () => {
    expect(placePanels({ location: 0, onTheRoad: false, ended: false })).toContain('merchant');
    expect(placePanels({ location: 2, onTheRoad: false, ended: false })).toEqual(['fishing']);
  });

  it('offers fishing only where the player stands at that lake', () => {
    const atLake = { location: 1, onTheRoad: false, ended: false } as const;
    expect(placePanels({ ...atLake, standing: 1 })).toEqual(['fishing']);
    // The chain has the player at Village Pond, but the player walked into Town.
    expect(placePanels({ ...atLake, standing: 0 })).toEqual([]);
    expect(placePanels({ ...atLake, standing: 'road' })).toEqual([]);
    expect(availablePanels({ ...atLake, standing: 0 })).not.toContain('fishing');
  });

  it('offers nothing of a place on the road, and the results after the season', () => {
    expect(placePanels({ location: 1, onTheRoad: true, ended: false, standing: 1 })).toEqual([]);
    expect(placePanels({ location: 1, onTheRoad: false, ended: true })).toEqual([
      'season',
      'museum',
    ]);
  });
});

describe('availablePanels', () => {
  it('carries the map everywhere, on the road and after the season end too (bug 162)', () => {
    for (const where of [
      { location: 0, onTheRoad: false, ended: false },
      { location: 1, onTheRoad: true, ended: false },
      { location: 1, onTheRoad: false, ended: true },
    ] as const) {
      expect(availablePanels(where)).toEqual(
        expect.arrayContaining(['map', 'inventory', 'journal']),
      );
    }
  });

  it("says why the map's trips wait", () => {
    expect(mapTripsClosed({ location: 0, onTheRoad: false, ended: false })).toBeUndefined();
    expect(mapTripsClosed({ location: 1, onTheRoad: true, ended: false })).toBe('road');
    expect(mapTripsClosed({ location: 1, onTheRoad: false, ended: true })).toBe('ended');
  });
});

describe('toggledPanel', () => {
  const road = availablePanels({ location: 1, onTheRoad: true, ended: false });

  it('opens a closed panel and closes the open one', () => {
    expect(toggledPanel(undefined, 'map', road)).toBe('map');
    expect(toggledPanel('map', 'map', road)).toBeUndefined();
    expect(toggledPanel('inventory', 'map', road)).toBe('map');
  });

  it('reads the panel on screen, not a request the board hides', () => {
    // The merchant was open in Town; on the road the board hides it, so M opens the map.
    expect(toggledPanel('merchant', 'map', road)).toBe('map');
    // And asking for the hidden merchant again changes nothing.
    expect(toggledPanel('merchant', 'merchant', road)).toBe('merchant');
  });

  it('changes nothing for a panel that cannot open where the player is', () => {
    expect(toggledPanel(undefined, 'merchant', road)).toBeUndefined();
    expect(toggledPanel('inventory', 'merchant', road)).toBe('inventory');
  });
});
