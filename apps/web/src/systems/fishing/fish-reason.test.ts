import { describe, expect, it } from 'vitest';

import {
  CARGO_FULL_LABEL,
  NO_TOOL_LABEL,
  gearBlocks,
  gearLabel,
  holdLabel,
  holdLine,
  isCargoFull,
  noToolLine,
} from './fish-reason.ts';
import type { SpotOffer } from './trip-here.ts';

/** Bug 138: the fish prompt says why the fish key cannot fish, instead of hiding. */

const FISH: SpotOffer = { kind: 'fish' };
const TRIP: SpotOffer = { kind: 'trip', seconds: 36 };
const SETUP: SpotOffer = { kind: 'setup', arrivalTime: 100 };
const NONE = { noTool: false, cargoFull: false };

describe('where the player stands', () => {
  it('asks a wading player onto the bank', () => {
    expect(holdLabel({ kind: 'wet' })).toBe('Step onto the bank');
    expect(holdLine({ kind: 'wet' })).toBe('Step out of the water: you cast from the bank.');
  });

  it('says how far and which way the grid comes in reach', () => {
    expect(holdLabel({ kind: 'far', meters: 35, side: 'left' })).toBe('Walk 35 m left to fish');
    expect(holdLabel({ kind: 'far', meters: 5, side: 'behind' })).toBe('Walk 5 m back to fish');
    expect(holdLine({ kind: 'far', meters: 35, side: 'right' })).toBe(
      'The grid is out of throwing range. Walk about 35 m to your right.',
    );
    expect(holdLine({ kind: 'far', meters: 10, side: 'ahead' })).toBe(
      'The grid is out of throwing range. Walk about 10 m ahead.',
    );
  });
});

describe('the gear', () => {
  it('keeps the offer words when nothing stands in the way', () => {
    expect(gearLabel(FISH, 'Fish', NONE)).toBe('Fish');
    expect(gearLabel(TRIP, 'Fish here (ready in 36 s)', NONE)).toBe('Fish here (ready in 36 s)');
    expect(gearBlocks(FISH, NONE)).toBe(false);
  });

  it('says no magnet works at the lake, for fishing and for a trip there, and dims', () => {
    const gear = { noTool: true, cargoFull: false };
    expect(gearLabel(FISH, 'Fish', gear)).toBe(NO_TOOL_LABEL);
    expect(gearLabel(TRIP, 'Fish here (ready in 36 s)', gear)).toBe(NO_TOOL_LABEL);
    expect(gearBlocks(FISH, gear)).toBe(true);
    expect(gearBlocks(TRIP, gear)).toBe(true);
    // A trip under way still counts down: its own wait comes first.
    expect(gearLabel(SETUP, 'Fish in 30 s', gear)).toBe('Fish in 30 s');
    expect(gearBlocks(SETUP, gear)).toBe(false);
    expect(noToolLine('Quarry Lake')).toBe('None of your magnets works at Quarry Lake.');
  });

  it('marks a full hold while the key still fishes (the chain lets the cast go)', () => {
    const gear = { noTool: false, cargoFull: true };
    expect(gearLabel(FISH, 'Fish', gear)).toBe(CARGO_FULL_LABEL);
    expect(gearBlocks(FISH, gear)).toBe(false);
    expect(gearLabel(TRIP, 'Fish here (ready in 36 s)', gear)).toBe('Fish here (ready in 36 s)');
  });

  it('reads a hold as full only when its weight is known and reaches the capacity', () => {
    expect(isCargoFull(15_000, 15_000)).toBe(true);
    expect(isCargoFull(14_999, 15_000)).toBe(false);
    expect(isCargoFull(undefined, 15_000)).toBe(false);
    expect(isCargoFull(0, 0)).toBe(false);
  });
});
