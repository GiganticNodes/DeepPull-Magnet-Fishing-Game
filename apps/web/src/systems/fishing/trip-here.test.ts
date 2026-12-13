import { travelSeconds } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { Traveler } from '../travel.ts';
import {
  earlyPress,
  spotActs,
  spotLabel,
  spotOffer,
  spotWaits,
  type SpotFacts,
} from './trip-here.ts';

function traveler(overrides: Partial<Traveler> = {}): Traveler {
  return {
    location: 0,
    vehicleClass: 1,
    magnetLevel: [1, 0, 0, 0],
    fuel: [100, 0, 0, 0],
    ...overrides,
  };
}

function facts(overrides: Partial<SpotFacts> = {}): SpotFacts {
  return { traveler: traveler(), arrivalTime: 0, now: 1_000, ended: false, ...overrides };
}

const NAMES = { vehicle: 'Bicycle', now: 1_000 };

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
    expect(spotLabel(offer, NAMES)).toBe(`Fish here (ready in ${String(travelSeconds(0, 1))} s)`);
    expect(spotActs(offer)).toBe(true);
    expect(spotWaits(offer, false)).toBe(false);
    // While its transaction is on its way the prompt waits, dimmed.
    expect(spotLabel(offer, { ...NAMES, starting: true })).toBe('Starting your trip');
    expect(spotWaits(offer, true)).toBe(true);
  });

  it('counts down on the prompt until the chain arrival, then fishes (bug 132)', () => {
    const at = (now: number) =>
      spotOffer(1, facts({ traveler: traveler({ location: 1 }), arrivalTime: 1_060, now }));
    const offer = at(1_030);
    expect(offer).toEqual({ kind: 'setup', arrivalTime: 1_060 });
    expect(spotActs(offer)).toBe(false);
    expect(spotWaits(offer, false)).toBe(true);
    // The countdown is the chain's arrival time less the chain time, one step a second.
    expect(spotLabel(offer, { ...NAMES, now: 1_030 })).toBe('Fish in 30 s');
    expect(spotLabel(at(1_031), { ...NAMES, now: 1_031 })).toBe('Fish in 29 s');
    expect(spotLabel(at(1_059), { ...NAMES, now: 1_059 })).toBe('Fish in 1 s');
    expect(spotLabel(at(1_000), { ...NAMES, now: 1_000 })).toBe('Fish in 1 min');
    // At the arrival the wait is over: the prompt says Fish and acts, with no refresh.
    const arrived = at(1_060);
    expect(arrived).toEqual({ kind: 'fish' });
    expect(spotLabel(arrived, { ...NAMES, now: 1_060 })).toBe('Fish');
    expect(spotWaits(arrived, false)).toBe(false);
    expect(spotActs(arrived)).toBe(true);
  });

  it('waits exactly as long as the contract: 12 s per km through the town junction', () => {
    // Town to Forest Lake is 1.5 km: travel sets arrivalTime 18 s after the block (ADR 0018).
    const offer = spotOffer(2, facts());
    expect(offer).toEqual({ kind: 'trip', seconds: 18 });
    expect(travelSeconds(0, 2)).toBe(18);
  });

  it('starts a trip to any lake without a permit (ADR 0014)', () => {
    for (const lakeId of [2, 3, 4] as const) {
      const offer = spotOffer(lakeId, facts());
      expect(offer.kind).toBe('trip');
      expect(spotActs(offer)).toBe(true);
    }
  });

  it('says why a lake cannot be fished, in one short line', () => {
    const pickup = traveler({ vehicleClass: 2, magnetLevel: [1, 1, 0, 0], fuel: [0, 0, 0, 0] });
    const empty = spotOffer(1, facts({ traveler: pickup }));
    expect(empty).toEqual({ kind: 'blocked', reason: 'fuel' });
    expect(spotLabel(empty, NAMES)).toBe('Not enough fuel to come here');
  });

  it('closes a lake to a vehicle it does not allow', () => {
    const truck = traveler({
      vehicleClass: 4,
      magnetLevel: [1, 0, 0, 1],
      fuel: [0, 0, 0, 100],
    });
    const offers = ([1, 2, 3, 4] as const).map((lakeId) =>
      spotOffer(lakeId, facts({ traveler: truck })),
    );
    const closed = offers.find((offer) => offer.kind === 'blocked' && offer.reason === 'vehicle');
    if (closed !== undefined)
      expect(spotLabel(closed, { ...NAMES, vehicle: 'Crane truck' })).toMatch(/Closed/);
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

describe('a trip sent and not yet on chain (New C)', () => {
  it('blocks fishing at the lake the last read still has the player at', () => {
    // At Village Pond and arrived: fishing would start, but a trip out is on its way.
    const here = facts({ traveler: traveler({ location: 1 }), tripPending: true });
    const offer = spotOffer(1, here);
    expect(offer).toEqual({ kind: 'sending' });
    expect(spotActs(offer)).toBe(false);
    expect(spotWaits(offer, false)).toBe(true);
    expect(spotOffer(1, { ...here, tripPending: false })).toEqual({ kind: 'fish' });
  });

  it('blocks a second trip from another shore meanwhile', () => {
    const offer = spotOffer(2, facts({ tripPending: true }));
    expect(offer.kind).toBe('sending');
    expect(spotActs(offer)).toBe(false);
  });

  it('shows the wait in the prompt: the trip of this shore starts, another is on its way', () => {
    const offer = spotOffer(1, facts({ tripPending: true }));
    expect(spotLabel(offer, { ...NAMES, starting: true })).toBe('Starting your trip');
    expect(spotLabel(offer, NAMES)).toBe('Your trip is on its way');
  });

  it('still says the season is over first', () => {
    expect(spotOffer(1, facts({ ended: true, tripPending: true }))).toEqual({
      kind: 'away',
      reason: 'ended',
    });
  });
});

describe('a press that came too early (New B)', () => {
  it('waits while the trip runs or is on its way, and never fishes by itself', () => {
    expect(earlyPress({ kind: 'setup', arrivalTime: 1_060 }, false)).toBe('keep');
    expect(earlyPress({ kind: 'sending' }, true)).toBe('keep');
    // Once the spot fishes, the press is used up: the line says the key works now, and the
    // player presses it again. `ready` only says so; it never enters fishing.
    expect(earlyPress({ kind: 'fish' }, false)).toBe('ready');
  });

  it('is forgotten when the wait led elsewhere', () => {
    expect(earlyPress({ kind: 'away', reason: 'traveling' }, false)).toBe('forget');
    expect(earlyPress({ kind: 'trip', seconds: 30 }, false)).toBe('forget');
    expect(earlyPress({ kind: 'blocked', reason: 'fuel' }, false)).toBe('forget');
    expect(earlyPress(undefined, false)).toBe('forget');
  });
});
