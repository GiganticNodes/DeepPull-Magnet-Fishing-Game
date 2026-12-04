import { describe, expect, it } from 'vitest';

import {
  SPECIES_NAMES,
  WILDLIFE_SPECIES,
  parseSeen,
  serializeSeen,
  sightingMeters,
  wildlifeJournal,
  wildlifeStorageKey,
} from './wildlife.ts';

describe('the wildlife journal', () => {
  it('has the 12 species of PRD 8.16, each with a name', () => {
    expect(WILDLIFE_SPECIES).toHaveLength(12);
    for (const species of WILDLIFE_SPECIES) expect(SPECIES_NAMES[species]).toBeTruthy();
  });

  it('marks the species seen and keeps the journal order', () => {
    const journal = wildlifeJournal(new Set(['cat', 'duck']));
    expect(journal.map((entry) => entry.species)).toEqual([...WILDLIFE_SPECIES]);
    expect(journal.filter((entry) => entry.seen).map((entry) => entry.species)).toEqual([
      'duck',
      'cat',
    ]);
  });

  it('reads stored sightings and drops anything that is not a species', () => {
    expect([...parseSeen(['deer', 'unicorn', 3, 'deer'])]).toEqual(['deer']);
    expect(parseSeen({ deer: true }).size).toBe(0);
    expect(parseSeen(null).size).toBe(0);
  });

  it('stores sightings in journal order', () => {
    expect(serializeSeen(new Set(['fireflies', 'duck']))).toEqual(['duck', 'fireflies']);
  });

  it('sees the eagle from farther than a cat', () => {
    expect(sightingMeters('eagle')).toBeGreaterThan(sightingMeters('cat'));
  });

  it('keeps one storage key per player scope', () => {
    expect(wildlifeStorageKey('1:0xgame:0xwallet')).toBe('deeppull:wildlife:v1:1:0xgame:0xwallet');
  });
});
