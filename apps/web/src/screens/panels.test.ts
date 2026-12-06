import { describe, expect, it } from 'vitest';

import { availablePanels, placePanels } from './panels.ts';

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
