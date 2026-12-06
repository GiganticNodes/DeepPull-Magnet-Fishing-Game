import {
  CAST_RESULT,
  entryWordValue,
  lakebedEntryByCode,
  packOutcomeWord,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { castView } from '../../systems/fishing-flow.ts';
import { resultText } from './result-text.ts';

function wordOf(code: number): bigint {
  const entry = lakebedEntryByCode(code);
  return packOutcomeWord({ code, grams: entry.grams, value: entryWordValue(entry) });
}

describe('resultText', () => {
  it('names a caught item with its weight, price, and tier', () => {
    const text = resultText(castView(CAST_RESULT.caught, wordOf(1), 2_000, false), true);
    expect(text).toEqual({ title: 'Bottle Caps', detail: '50 g, worth 2 coins.', tier: 'junk' });
  });

  it('says that a container is worth nothing closed and gives it no tier', () => {
    const text = resultText(castView(CAST_RESULT.caught, wordOf(49), 2_000, false), true);
    expect(text.title).toBe('Tin Coin Box');
    expect(text.detail).toBe('1.2 kg. A container is worth nothing until it is opened.');
    expect(text.tier).toBeUndefined();
  });

  it('tells an explosion from a defusal', () => {
    const word = wordOf(58);
    expect(resultText(castView(CAST_RESULT.hazard, word, 2_000, false), true)).toMatchObject({
      title: 'Old Grenade went off',
      detail: 'It cost you 15 coins, or all you had.',
    });
    expect(resultText(castView(CAST_RESULT.hazard, word, 2_000, true), true)).toMatchObject({
      title: 'Old Grenade defused',
      detail: 'Your kit made it safe. The bounty of 15 coins is in your cargo.',
    });
  });

  it('gives the weight bound of a stuck object in kilograms', () => {
    expect(resultText(castView(CAST_RESULT.stuckAlmost, 0n, 5_000, false), true)).toMatchObject({
      title: 'Stuck: almost',
      detail: 'It weighs more than 5 kg and at most 10 kg. Come back with a stronger magnet.',
    });
    expect(resultText(castView(CAST_RESULT.stuckImmovable, 0n, 5_000, false), true)).toMatchObject({
      title: 'Stuck: immovable',
      detail: 'It weighs more than 40 kg. Only a much stronger magnet moves it.',
    });
  });

  it('lets a stuck drifter slip away instead of naming the cell (ADR 0015)', () => {
    expect(resultText(castView(CAST_RESULT.stuckHeavy, 0n, 5_000, false), false)).toEqual({
      title: 'It drifted off',
      detail: 'Something drifting past, 10 kg to 40 kg, slipped off the magnet.',
      tier: undefined,
    });
    expect(
      resultText(castView(CAST_RESULT.stuckImmovable, 0n, 5_000, false), false).detail,
    ).toContain('more than 40 kg');
    expect(resultText(castView(CAST_RESULT.empty, 0n, 2_000, false), false).title).toBe(
      'Nothing this time',
    );
    const drifted = resultText(castView(CAST_RESULT.caught, wordOf(1), 2_000, false), false);
    expect(drifted.title).toBe('Bottle Caps');
  });

  it('explains an empty cast and a full cargo', () => {
    expect(resultText(castView(CAST_RESULT.empty, 0n, 2_000, false), true).title).toBe(
      'Nothing here',
    );
    expect(resultText(castView(CAST_RESULT.cargoFull, 0n, 2_000, false), true).title).toBe(
      'Cargo full',
    );
  });
});
