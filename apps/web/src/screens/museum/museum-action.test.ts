import {
  CAST_RESULT,
  entryWordValue,
  lakebedEntryByCode,
  packOutcomeWord,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { EXHIBIT_STATE } from '../../chain/exhibit.ts';
import type { OwnRecord } from '../../state/record-book.ts';
import {
  IN_MUSEUM_LABEL,
  MUSEUM_BUTTON_LABEL,
  MUSEUM_HINT,
  museumActionOf,
  showsMuseumHint,
} from './museum-action.ts';

/** The museum part of a catch outside the museum, and the hint that explains it. */

const HANDLE = `0x${'00'.repeat(32)}` as const;
const WRENCH = 16;
const TIN_COIN_BOX = 49;
const COPPER_COINS = 105;
const HOLDER = { cargoEpoch: [0, 0, 0, 0] };

function record(code: number, overrides: Partial<OwnRecord> = {}): OwnRecord {
  const entry = lakebedEntryByCode(code);
  return {
    id: 1n,
    lakeId: 1,
    cell: 0,
    toolClass: 1,
    vehicleClass: 1,
    capacityGrams: 5_000,
    cargoEpoch: 0,
    timestamp: 1_000,
    opened: false,
    exhibitState: EXHIBIT_STATE.none,
    sold: false,
    result: CAST_RESULT.caught,
    hooked: true,
    outcome: packOutcomeWord({ code, grams: entry.grams, value: entryWordValue(entry) }),
    contentCode: 0,
    handles: { outcome: HANDLE, contentCode: HANDLE },
    ...overrides,
  };
}

describe('museumActionOf', () => {
  it('offers the museum button for a catch that was never registered', () => {
    expect(museumActionOf(record(WRENCH), HOLDER)).toBe('register');
  });

  it('offers it for an opened container with its content', () => {
    const opened = record(TIN_COIN_BOX, { opened: true, contentCode: COPPER_COINS });
    expect(museumActionOf(opened, HOLDER)).toBe('register');
  });

  it('offers nothing for a closed container: it is opened first', () => {
    expect(museumActionOf(record(TIN_COIN_BOX), HOLDER)).toBeUndefined();
  });

  it('follows a registration on its way and a find on show', () => {
    for (const state of [EXHIBIT_STATE.requested, EXHIBIT_STATE.requestedWithContent]) {
      expect(museumActionOf(record(WRENCH, { exhibitState: state }), HOLDER)).toBe('registering');
    }
    const shown = record(WRENCH, { exhibitState: EXHIBIT_STATE.registered });
    expect(museumActionOf(shown, HOLDER)).toBe('registered');
  });
});

describe('showsMuseumHint', () => {
  it('shows while a row offers the museum button or a registration is on its way', () => {
    expect(showsMuseumHint(['registered', undefined, 'register'])).toBe(true);
    expect(showsMuseumHint(['registering'])).toBe(true);
  });

  it('hides when every find is on show already or nothing can be registered', () => {
    expect(showsMuseumHint(['registered', 'registered'])).toBe(false);
    expect(showsMuseumHint([undefined])).toBe(false);
    expect(showsMuseumHint([])).toBe(false);
  });
});

describe('museum words', () => {
  it('name the museum, never a sale or a listing, and use no em dash', () => {
    expect(MUSEUM_BUTTON_LABEL).toBe('Museum');
    expect(IN_MUSEUM_LABEL).toBe('In museum');
    expect(MUSEUM_HINT).toBe(
      'Museum shows a find to everyone for points. It is not a sale: you keep it.',
    );
    for (const words of [MUSEUM_BUTTON_LABEL, IN_MUSEUM_LABEL, MUSEUM_HINT]) {
      expect(words).not.toMatch(/\u2014/u);
    }
  });
});
