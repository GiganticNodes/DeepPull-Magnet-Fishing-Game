import { CHARACTERS, travelSeconds } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { SpotFacts } from '../fishing/trip-here.ts';
import type { Traveler } from '../travel.ts';
import {
  keepsCounter,
  townArrivingLine,
  townBlockedLine,
  townOffer,
  townSetupLine,
  townTripLabel,
  townTripStartedLine,
} from './town-trip.ts';

function traveler(overrides: Partial<Traveler> = {}): Traveler {
  return {
    location: 1,
    vehicleClass: 1,
    magnetLevel: [1, 0, 0, 0],
    fuel: [100, 0, 0, 0],
    ...overrides,
  };
}

function facts(overrides: Partial<SpotFacts> = {}): SpotFacts {
  return { traveler: traveler(), arrivalTime: 0, now: 1_000, ended: false, ...overrides };
}

describe('what Town counters offer', () => {
  it('opens where the chain has the player in Town and arrived', () => {
    expect(townOffer(facts({ traveler: traveler({ location: 0 }) }))).toEqual({ kind: 'open' });
    expect(townTripLabel('merchant', { kind: 'open' })).toBe(CHARACTERS.merchant.name);
  });

  it('offers the trip with the chain minimum travel time when the chain has the player at a lake', () => {
    const offer = townOffer(facts());
    expect(offer).toEqual({ kind: 'trip', seconds: travelSeconds(1, 0) });
    expect(townTripLabel('streetVendor', offer)).toMatch(/^Travel here \(.+\)$/);
    expect(townTripStartedLine(travelSeconds(1, 0))).toMatch(/^Trip to Town started/);
  });

  it('waits for the arrival while the trip to Town runs', () => {
    const offer = townOffer(facts({ traveler: traveler({ location: 0 }), arrivalTime: 1_030 }));
    expect(offer).toEqual({ kind: 'setup', arrivalTime: 1_030 });
    expect(townTripLabel('merchant', offer)).toBe(CHARACTERS.merchant.name);
    expect(townSetupLine(30)).toBe('Arriving in Town: 30 s');
    expect(townSetupLine(0)).toBe('Arriving in Town');
  });

  it('promises the counter asked for during the trip to Town on arrival', () => {
    // A press at the merchant while the departure trip runs: the sheet opens by itself then.
    expect(townArrivingLine(9)).toBe('Arriving in Town in 9 s: the counter opens then.');
    expect(townArrivingLine(0.4)).toBe('Arriving in Town in 1 s: the counter opens then.');
    expect(townArrivingLine(0)).toBe('Arriving in Town: the counter opens then.');
  });

  it('never starts a trip while another one runs or after the season', () => {
    expect(townOffer(facts({ arrivalTime: 1_500 }))).toEqual({ kind: 'away', reason: 'traveling' });
    expect(townOffer(facts({ ended: true }))).toEqual({ kind: 'away', reason: 'ended' });
  });

  it('sends a player without the fuel for the way to the tow', () => {
    const offer = townOffer(
      facts({
        traveler: traveler({ vehicleClass: 2, magnetLevel: [1, 1, 0, 0], fuel: [100, 0, 0, 0] }),
      }),
    );
    expect(offer).toEqual({ kind: 'blocked', reason: 'fuel' });
    expect(townBlockedLine('fuel')).toMatch(/tow/);
    expect(townTripLabel('mechanic', offer)).toBe(CHARACTERS.mechanic.name);
  });

  it('leaves the angler, who keeps no counter, by name', () => {
    expect(keepsCounter('angler')).toBe(false);
    expect(townTripLabel('angler', townOffer(facts()))).toBe(CHARACTERS.angler.name);
  });
});
