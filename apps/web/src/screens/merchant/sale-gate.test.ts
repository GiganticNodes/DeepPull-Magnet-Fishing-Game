import { describe, expect, it } from 'vitest';

import {
  ARRIVAL_RETRIES,
  arrivalLine,
  closedContainersLine,
  retriesOnArrival,
  saleGate,
  type SaleFacts,
} from './sale-gate.ts';

const LOADED: SaleFacts = {
  cargo: 'loaded',
  readingBook: false,
  opening: false,
  arrivesIn: 0,
  armed: false,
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
      'A closed container sells for nothing. Open it below first.',
    );
    expect(closedContainersLine(2)).toBe(
      '2 closed containers sell for nothing. Open them below first.',
    );
  });
});
