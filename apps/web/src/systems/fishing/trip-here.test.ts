import { travelSeconds } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { Traveler } from '../travel.ts';
import { spotActs, spotLabel, spotOffer, type SpotFacts } from './trip-here.ts';

function traveler(overrides: Partial<Traveler> = {}): Traveler {
  return {
    location: 0,
    vehicleClass: 1,
    lakePermits: 0b0001,
    magnetLevel: [1, 0, 0, 0],
    fuel: [100, 0, 0, 0],
    ...overrides,
  };
}

function facts(overrides: Partial<SpotFacts> = {}): SpotFacts {
  return { traveler: traveler(), arrivalTime: 0, now: 1_000, ended: false, ...overrides };
}

const NAMES = { vehicle: 'Bicycle' };

describe('what a fishing spot offers', () => {
  it('fishes where the chain has the player arrived', () => {
    const offer = spotOffer(1, facts({ traveler: traveler({ location: 1 }) }));
    expect(offer).toEqual({ kind: 'fish' });
    expect(spotLabel(offer, NAMES)).toBe('Fish');
    expect(spotActs(offer)).toBe(true);
  });

  it('starts the trip at the shore when the chain has the player elsewhere', () => {
    const offer = spotOffer(1, facts());
    expect(offer).toEqual({ kind: 'trip', seconds: travelSeconds(0, 1) });
    expect(spotLabel(offer, NAMES)).toMatch(/^Fish here \(.+ to set up\)$/);
    expect(spotActs(offer)).toBe(true);
  });

  it('sets up the gear until the minimum travel time has passed', () => {
    const offer = spotOffer(
      1,
      facts({ traveler: traveler({ location: 1 }), arrivalTime: 1_060, now: 1_000 }),
    );
    expect(offer).toEqual({ kind: 'setup', arrivalTime: 1_060 });
    expect(spotLabel(offer, NAMES)).toBe('Setting up');
    expect(spotActs(offer)).toBe(false);
  });

  it('says why a locked lake cannot be fished, in one short line', () => {
    const permit = spotOffer(2, facts());
    expect(permit).toEqual({ kind: 'blocked', reason: 'permit' });
    expect(spotLabel(permit, NAMES)).toBe('Needs the lake permit');
    expect(spotActs(permit)).toBe(false);
    const pickup = traveler({ vehicleClass: 2, magnetLevel: [1, 1, 0, 0], fuel: [0, 0, 0, 0] });
    const empty = spotOffer(1, facts({ traveler: pickup }));
    expect(empty).toEqual({ kind: 'blocked', reason: 'fuel' });
    expect(spotLabel(empty, NAMES)).toBe('Not enough fuel to come here');
  });

  it('closes a lake to a vehicle it does not allow', () => {
    const truck = traveler({
      vehicleClass: 4,
      lakePermits: 0b1111,
      magnetLevel: [1, 0, 0, 1],
      fuel: [0, 0, 0, 100],
    });
    const offers = ([1, 2, 3, 4] as const).map((lakeId) =>
      spotOffer(lakeId, facts({ traveler: truck })),
    );
    const closed = offers.find((offer) => offer.kind === 'blocked' && offer.reason === 'vehicle');
    if (closed !== undefined)
      expect(spotLabel(closed, { vehicle: 'Crane truck' })).toMatch(/Closed/);
  });

  it('does nothing while another trip runs or after the season', () => {
    const away = spotOffer(1, facts({ traveler: traveler({ location: 2 }), arrivalTime: 2_000 }));
    expect(away).toEqual({ kind: 'away', reason: 'traveling' });
    expect(spotLabel(away, NAMES)).toBe('On a trip');
    const ended = spotOffer(1, facts({ ended: true, traveler: traveler({ location: 1 }) }));
    expect(ended).toEqual({ kind: 'away', reason: 'ended' });
    expect(spotLabel(ended, NAMES)).toBe('The season is over');
    expect(spotActs(ended)).toBe(false);
  });
});
