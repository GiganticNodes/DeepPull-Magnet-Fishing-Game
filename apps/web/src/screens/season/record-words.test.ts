import { packOutcomeWord } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { contentWords, entryName, outcomeWords, rollRange } from './record-words.ts';

describe('entryName', () => {
  it('names a table entry, an empty cell, and a code the catalog does not know', () => {
    expect(entryName(1)).toBe('Bottle Caps');
    expect(entryName(0)).toBe('Nothing');
    expect(entryName(125)).toBe('Unknown code 125');
  });
});

describe('outcomeWords', () => {
  it('says None for a cast that brought nothing up', () => {
    expect(outcomeWords(0n)).toBe('None');
  });

  it('describes an item, a container, and a hazard from the fields of the word', () => {
    expect(outcomeWords(packOutcomeWord({ code: 1, grams: 50, value: 2 }))).toBe(
      'Bottle Caps, 50 g, worth 2 coins',
    );
    expect(outcomeWords(packOutcomeWord({ code: 49, grams: 1_200, value: 0 }))).toBe(
      'Tin Coin Box, 1.2 kg',
    );
    expect(outcomeWords(packOutcomeWord({ code: 58, grams: 600, value: 15 }))).toBe(
      'Old Grenade, 600 g, penalty 15 coins',
    );
  });

  it('admits a word it cannot read', () => {
    expect(outcomeWords(packOutcomeWord({ code: 125, grams: 1, value: 1 }))).toBe(
      'Unknown code 125',
    );
    expect(outcomeWords(1n << 60n)).toBe('Not a valid outcome word');
  });
});

describe('contentWords', () => {
  it('names a content with its tier', () => {
    expect(contentWords(101)).toEqual({ name: 'Soggy Letter', tier: 0 });
    expect(contentWords(116)).toEqual({ name: 'Torn Treasure Map', tier: 3 });
  });

  it('says Nothing for no content and admits an unknown code', () => {
    expect(contentWords(0)).toEqual({ name: 'Nothing', tier: undefined });
    expect(contentWords(200)).toEqual({ name: 'Unknown content 200', tier: undefined });
  });
});

describe('rollRange', () => {
  it('spans the rolls of an entry, first to last', () => {
    expect(rollRange({ lowerBound: 1_000, slots: 250 })).toBe('1,000 to 1,249');
    expect(rollRange({ lowerBound: 7, slots: 1 })).toBe('7');
  });
});
