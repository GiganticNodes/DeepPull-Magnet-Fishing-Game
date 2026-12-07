import { describe, expect, it } from 'vitest';

import type { Traveler } from '../travel.ts';
import {
  ARRIVAL_GRACE_SECONDS,
  RETRY_SECONDS,
  departureToSend,
  noteFailure,
  type SendFacts,
} from './departure-send.ts';

/** In Town with the starter car and a pickup with a full tank. */
const IN_TOWN: Traveler = {
  location: 0,
  vehicleClass: 1,
  magnetLevel: [1, 1, 0, 0],
  fuel: [0, 200, 0, 0],
};

function facts(change: Partial<SendFacts> = {}): SendFacts {
  return {
    desire: 1,
    traveler: IN_TOWN,
    arrivalTime: 1_000,
    now: 1_100,
    ended: false,
    busy: false,
    failure: undefined,
    ...change,
  };
}

describe('when the departure trigger sends travel (ADR 0018)', () => {
  it('sends to the place the player heads for, once the chain has it arrived', () => {
    expect(departureToSend(facts())).toBe(1);
    expect(departureToSend(facts({ desire: 4 }))).toBe(4);
  });

  it('sends nothing when the player heads where the chain has it already', () => {
    expect(departureToSend(facts({ desire: 0 }))).toBeUndefined();
  });

  it('waits for the arrival of the trip under way, with a second of grace for the block', () => {
    expect(departureToSend(facts({ now: 999 }))).toBeUndefined();
    expect(departureToSend(facts({ now: 1_000 }))).toBeUndefined();
    expect(departureToSend(facts({ now: 1_000 + ARRIVAL_GRACE_SECONDS }))).toBe(1);
  });

  it('sends one transaction at a time: nothing while anything else runs', () => {
    expect(departureToSend(facts({ busy: true }))).toBeUndefined();
  });

  it('sends nothing after the season', () => {
    expect(departureToSend(facts({ ended: true }))).toBeUndefined();
  });

  it('never sends a trip the contract would refuse: a closed road or a short tank', () => {
    const crane: Traveler = {
      ...IN_TOWN,
      vehicleClass: 4,
      magnetLevel: [1, 1, 1, 1],
      fuel: [0, 0, 0, 1_600],
    };
    expect(departureToSend(facts({ traveler: crane, desire: 2 }))).toBeUndefined();
    const dry: Traveler = { ...IN_TOWN, vehicleClass: 2, fuel: [0, 7, 0, 0] };
    expect(departureToSend(facts({ traveler: dry, desire: 1 }))).toBeUndefined();
    expect(departureToSend(facts({ traveler: { ...dry, fuel: [0, 8, 0, 0] }, desire: 1 }))).toBe(1);
  });

  it('tries a failed send again after a pause, a few times, then waits for a new desire', () => {
    let failure = noteFailure(undefined, 1, 1_100);
    expect(departureToSend(facts({ failure }))).toBeUndefined();
    expect(departureToSend(facts({ failure, now: 1_100 + (RETRY_SECONDS[0] ?? 0) }))).toBe(1);
    for (const pause of RETRY_SECONDS.slice(1)) {
      failure = noteFailure(failure, 1, 1_200);
      expect(departureToSend(facts({ failure, now: 1_200 + pause - 1 }))).toBeUndefined();
      expect(departureToSend(facts({ failure, now: 1_200 + pause }))).toBe(1);
    }
    failure = noteFailure(failure, 1, 1_300);
    expect(failure.count).toBe(RETRY_SECONDS.length + 1);
    expect(departureToSend(facts({ failure, now: 9_999 }))).toBeUndefined();
    // Another place is a new desire: no pause.
    expect(departureToSend(facts({ failure, desire: 3, now: 1_300 }))).toBe(3);
    expect(noteFailure(failure, 3, 1_400).count).toBe(1);
  });
});
