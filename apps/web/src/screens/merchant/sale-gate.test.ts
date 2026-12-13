import { describe, expect, it } from 'vitest';

import {
  ARRIVAL_RETRIES,
  arrivalLine,
  arrivingLine,
  closedContainersLine,
  closedSaleLine,
  retriesOnArrival,
  saleGate,
  townArrival,
  type SaleFacts,
} from './sale-gate.ts';

const LOADED: SaleFacts = {
  cargo: 'loaded',
  readingBook: false,
  opening: false,
  arrivesIn: 0,
  armed: false,
  arrival: { kind: 'arrived' },
  sellable: true,
};

describe('saleGate', () => {
  it('lets a loaded hold be sold once everything is read', () => {
    expect(saleGate(LOADED)).toEqual({ kind: 'ready' });
  });

  it('says what to do with an empty hold instead of a silent grey button', () => {
    expect(saleGate({ ...LOADED, cargo: 'empty' })).toEqual({
      kind: 'blocked',
      line: 'Your hold is empty. Bring a haul from a lake.',
    });
  });

  it('says when the cargo could not be read and how to read it again', () => {
    const gate = saleGate({ ...LOADED, cargo: 'failed' });
    expect(gate.kind).toBe('blocked');
    expect(gate.kind === 'blocked' && gate.line).toMatch(/could not be read\. Close the counter/);
  });

  it('waits for the cargo and the catches to be read', () => {
    expect(saleGate({ ...LOADED, cargo: 'reading' })).toEqual({
      kind: 'wait',
      line: 'Reading your cargo.',
    });
    expect(saleGate({ ...LOADED, readingBook: true })).toEqual({
      kind: 'wait',
      line: 'Checking for closed containers.',
    });
  });

  it('waits for a container opened at the counter, so its value is sold with the hold', () => {
    expect(saleGate({ ...LOADED, opening: true })).toEqual({
      kind: 'wait',
      line: 'Opening the container. The sale waits for it.',
    });
    // The opening changes the cargo: its new value is read before the sale.
    expect(saleGate({ ...LOADED, opening: true, cargo: 'reading' }).kind).toBe('wait');
  });

  it('counts down a sale the chain refused before the arrival, which then goes by itself', () => {
    expect(saleGate({ ...LOADED, armed: true, arrivesIn: 9 })).toEqual({
      kind: 'wait',
      line: 'Arriving in Town in 9 s. The sale goes through then.',
    });
    expect(saleGate({ ...LOADED, armed: true, arrivesIn: 0 })).toEqual({
      kind: 'wait',
      line: 'Arriving in Town. The sale goes through then.',
    });
  });
});

describe('arrivalLine', () => {
  it('rounds the seconds up and drops them once the arrival is due', () => {
    expect(arrivalLine(8.2)).toBe('Arriving in Town in 9 s. The sale goes through then.');
    expect(arrivalLine(-3)).toBe('Arriving in Town. The sale goes through then.');
  });
});

describe('retriesOnArrival', () => {
  it('sends again only a sale refused for the arrival, a few times at most', () => {
    expect(retriesOnArrival('NotArrived', 0)).toBe(true);
    expect(retriesOnArrival('NotArrived', ARRIVAL_RETRIES - 1)).toBe(true);
    expect(retriesOnArrival('NotArrived', ARRIVAL_RETRIES)).toBe(false);
    expect(retriesOnArrival('NotInTown', 0)).toBe(false);
    expect(retriesOnArrival('Unknown', 0)).toBe(false);
    expect(retriesOnArrival(undefined, 0)).toBe(false);
  });
});

describe('closedContainersLine', () => {
  it('points at the containers listed below the warning', () => {
    expect(closedContainersLine(0)).toBeUndefined();
    expect(closedContainersLine(1)).toBe(
      'A closed container sells for nothing, so Sell all leaves it in your hold. Open it first.',
    );
    expect(closedContainersLine(2)).toBe(
      '2 closed containers sell for nothing, so Sell all leaves them in your hold. Open them first.',
    );
  });
});

describe('closedSaleLine', () => {
  it('asks before a closed container is sold unopened', () => {
    expect(closedSaleLine(1)).toBe(
      'The ticked closed container sells for nothing, and what is inside is lost. Sell it unopened?',
    );
    expect(closedSaleLine(3)).toMatch(/^3 ticked closed containers .* Sell them unopened\?$/);
  });
});

describe('townArrival', () => {
  const FACTS = {
    location: 0,
    arrivalTime: 1_000,
    now: 1_010,
    blockTime: 1_000,
    tripRunning: false,
  };

  it('counts the player arrived once a block is past the arrival in Town', () => {
    expect(townArrival(FACTS)).toEqual({ kind: 'arrived' });
  });

  it('waits for a block past the arrival, even when the clock says it is over', () => {
    // The gas estimate runs on the latest block: a sale sent now would meet `NotArrived`.
    expect(townArrival({ ...FACTS, blockTime: 996 })).toEqual({ kind: 'arriving', secondsLeft: 0 });
    expect(townArrival({ ...FACTS, now: 990, blockTime: 988 })).toEqual({
      kind: 'arriving',
      secondsLeft: 10,
    });
  });

  it('waits while the chain still has the player at a lake', () => {
    expect(townArrival({ ...FACTS, location: 2 }).kind).toBe('arriving');
  });

  it('waits while a trip is on its way, whatever the last read says', () => {
    // A trip mined before the sale would make it revert with `NotInTown`.
    expect(townArrival({ ...FACTS, tripRunning: true })).toEqual({ kind: 'tripSent' });
  });
});

describe('saleGate and the arrival in Town', () => {
  it('keeps the sale waiting with a short reason until the arrival is on chain', () => {
    expect(saleGate({ ...LOADED, arrival: { kind: 'arriving', secondsLeft: 12 } })).toEqual({
      kind: 'wait',
      line: arrivingLine({ kind: 'arriving', secondsLeft: 12 }),
    });
    expect(arrivingLine({ kind: 'arriving', secondsLeft: 12 })).toMatch(/^Arriving in Town in /);
    expect(arrivingLine({ kind: 'arriving', secondsLeft: 0 })).toBe('Arriving in Town.');
    expect(saleGate({ ...LOADED, arrival: { kind: 'tripSent' } })).toEqual({
      kind: 'wait',
      line: 'Your trip is on its way to the chain. Selling waits.',
    });
  });

  it('says what to do when only closed containers are left', () => {
    expect(saleGate({ ...LOADED, sellable: false })).toEqual({
      kind: 'blocked',
      line: 'Only closed containers are left. Open them first.',
    });
  });
});
