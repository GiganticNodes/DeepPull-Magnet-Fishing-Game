import {
  CAST_RESULT,
  CELL_COOLDOWN_SECONDS,
  CODE_RANGES,
  magnetCapacityGrams,
  packOutcomeWord,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { Knowledge, type CastLearning } from '../src/knowledge.ts';

const NOW = 1_800_000_000;

function cast(overrides: Partial<CastLearning> = {}): CastLearning {
  return {
    lakeId: 1,
    cell: 13,
    at: NOW,
    recordId: 1n,
    vehicleClass: 1,
    capacityGrams: 2_000,
    result: CAST_RESULT.empty,
    outcomeWord: 0n,
    ...overrides,
  };
}

const CONTAINER_WORD = packOutcomeWord({
  code: CODE_RANGES.container.first,
  grams: 3_000,
  value: 0,
});
const ITEM_WORD = packOutcomeWord({ code: 1, grams: 500, value: 2 });

describe('Knowledge', () => {
  it('remembers the latest cast of a cell per lake', () => {
    const knowledge = new Knowledge();
    knowledge.noteCast(1, 13, NOW);
    knowledge.noteCast(1, 13, NOW - 50);
    knowledge.noteCast(4, 13, NOW - 70);
    expect(knowledge.lake(1).lastCastAt.get(13)).toBe(NOW);
    expect(knowledge.lake(4).lastCastAt.get(13)).toBe(NOW - 70);
    expect(knowledge.lake(2).lastCastAt.size).toBe(0);
  });

  it('turns a cooldown revert into the time of the last cast', () => {
    const knowledge = new Knowledge();
    knowledge.noteCooling(4, 20, NOW + 300);
    expect(knowledge.lake(4).lastCastAt.get(20)).toBe(NOW + 300 - CELL_COOLDOWN_SECONDS);
  });

  it('notes the strain bound of a stuck object', () => {
    const knowledge = new Knowledge();
    knowledge.learnCast(cast({ cell: 1, result: CAST_RESULT.stuckAlmost }));
    knowledge.learnCast(cast({ cell: 2, result: CAST_RESULT.stuckHeavy }));
    knowledge.learnCast(cast({ cell: 3, result: CAST_RESULT.stuckImmovable }));
    const notes = knowledge.lake(1).notes;
    expect(notes.get(1)?.liftableFrom).toBe(4_000);
    expect(notes.get(2)?.liftableFrom).toBe(16_000);
    // Nothing at Village Pond outweighs what the heavy truck lifts at level 3.
    expect(notes.get(3)?.liftableFrom).toBe(magnetCapacityGrams(3, 3));
  });

  it('never calls an Immovable object liftable by the tool that reported it', () => {
    const knowledge = new Knowledge();
    const crane = magnetCapacityGrams(4, 3);
    knowledge.learnCast(
      cast({ lakeId: 4, capacityGrams: crane, result: CAST_RESULT.stuckImmovable }),
    );
    expect(knowledge.lake(4).notes.get(13)?.liftableFrom).toBeGreaterThan(crane);
  });

  it('forgets a cell whose content left the lakebed', () => {
    const knowledge = new Knowledge();
    knowledge.learnCast(cast({ result: CAST_RESULT.stuckAlmost }));
    knowledge.learnCast(
      cast({ result: CAST_RESULT.caught, outcomeWord: ITEM_WORD, capacityGrams: 5_000 }),
    );
    expect(knowledge.lake(1).notes.has(13)).toBe(false);
    knowledge.mapPlaced(1, 13);
    knowledge.learnCast(cast({ result: CAST_RESULT.hazard, outcomeWord: ITEM_WORD }));
    expect(knowledge.lake(1).notes.has(13)).toBe(false);
  });

  it('keeps a treasure mark when the find is too heavy for now', () => {
    const knowledge = new Knowledge();
    knowledge.mapPlaced(1, 13);
    knowledge.learnCast(cast({ result: CAST_RESULT.stuckAlmost }));
    expect(knowledge.lake(1).notes.get(13)).toEqual({ treasure: true, liftableFrom: 4_000 });
  });

  it('lists caught containers to open, and drops them once opened', () => {
    const knowledge = new Knowledge();
    knowledge.learnCast(
      cast({ recordId: 5n, result: CAST_RESULT.caught, outcomeWord: CONTAINER_WORD }),
    );
    knowledge.learnCast(cast({ recordId: 6n, result: CAST_RESULT.caught, outcomeWord: ITEM_WORD }));
    expect(knowledge.toOpen).toEqual([{ recordId: 5n, vehicleClass: 1 }]);
    knowledge.dropRecord(5n);
    expect(knowledge.toOpen).toEqual([]);
  });

  it('flags a full hold until its cargo is sold, and forgets the containers of that hold', () => {
    const knowledge = new Knowledge();
    knowledge.learnCast(
      cast({ recordId: 1n, result: CAST_RESULT.caught, outcomeWord: CONTAINER_WORD }),
    );
    knowledge.learnCast(
      cast({
        recordId: 2n,
        vehicleClass: 2,
        result: CAST_RESULT.caught,
        outcomeWord: CONTAINER_WORD,
      }),
    );
    knowledge.learnCast(cast({ recordId: 3n, cell: 14, result: CAST_RESULT.cargoFull }));
    expect(knowledge.cargoFull(1)).toBe(true);
    expect(knowledge.cargoFull(2)).toBe(false);
    // The object fits the magnet: it waits in the cell for the next trip.
    expect(knowledge.lake(1).notes.get(14)?.liftableFrom).toBe(2_000);

    knowledge.sold(1);
    expect(knowledge.cargoFull(1)).toBe(false);
    expect(knowledge.toOpen).toEqual([{ recordId: 2n, vehicleClass: 2 }]);
  });

  it('refuses a result outside the seven codes without naming the value', () => {
    const knowledge = new Knowledge();
    expect(() => {
      knowledge.learnCast(cast({ result: 9 }));
    }).toThrow('A cast result is outside 0 to 6.');
  });
});
