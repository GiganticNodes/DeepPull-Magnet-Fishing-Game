import { ZONES } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { cellLabel, knowledgeText } from './cell-label.ts';

const SHORE = ZONES[0];
const NOW = 10_000;

describe('cellLabel', () => {
  it('names a clear cell with its zone', () => {
    expect(
      cellLabel({
        cell: 0,
        zone: SHORE,
        reachable: true,
        murkySeconds: 0,
        knowledge: undefined,
        now: NOW,
      }),
    ).toBe('A1, Shore');
  });

  it('says when the cable does not reach and when the water is murky', () => {
    expect(
      cellLabel({
        cell: 26,
        zone: ZONES[1],
        reachable: false,
        murkySeconds: 0,
        knowledge: undefined,
        now: NOW,
      }),
    ).toBe('C3, Mid, out of reach');
    expect(
      cellLabel({
        cell: 1,
        zone: SHORE,
        reachable: true,
        murkySeconds: 125,
        knowledge: undefined,
        now: NOW,
      }),
    ).toBe('B1, Shore, murky for 2 min 5 s');
  });
});

describe('knowledgeText', () => {
  it('gives a stuck object its weight range and whether it can be lifted now', () => {
    const almost = {
      strain: 'almost' as const,
      bound: { aboveGrams: 2_000, atMostGrams: 4_000 },
      liftable: true,
      stale: false,
      at: 9_000,
    };
    expect(knowledgeText({ stuck: almost }, NOW)).toEqual([
      'stuck almost, 2 kg to 4 kg, liftable now',
    ]);
    expect(
      knowledgeText(
        {
          stuck: {
            ...almost,
            strain: 'immovable',
            bound: { aboveGrams: 40_000, atMostGrams: undefined },
            liftable: false,
          },
        },
        NOW,
      ),
    ).toEqual(['stuck immovable, over 40 kg']);
    expect(knowledgeText({ stuck: { ...almost, stale: true } }, NOW)).toEqual([
      'stuck almost, 2 kg to 4 kg, may be gone',
    ]);
  });

  it('gives a signal its age and says when it may be old', () => {
    expect(knowledgeText({ signal: { value: 2, at: 9_700, stale: false } }, NOW)).toEqual([
      'signal valuable, 5 min ago',
    ]);
    expect(knowledgeText({ signal: { value: 1, at: 9_700, stale: true } }, NOW)).toEqual([
      'signal metal, 5 min ago, may be old',
    ]);
  });

  it('names a treasure cell', () => {
    expect(knowledgeText({ treasure: { lakeId: 2, cell: 40, at: 1 } }, NOW)).toEqual([
      'treasure map: an Epic or Legendary find',
    ]);
  });
});
