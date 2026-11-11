import type { SeasonInstance } from '@deeppull/fhe-client';
import { describe, expect, it } from 'vitest';

import { seasonLabel, seasonStatus } from './season-text.ts';

const season: SeasonInstance = {
  season: 'showcase',
  network: 'sepolia',
  chainId: 11_155_111,
  game: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  seasonStart: 10_000,
  seasonEnd: 10_000 + 2 * 24 * 60 * 60,
  playerCap: 32,
  deployBlock: 1,
};

describe('seasonLabel', () => {
  it('names the two seasons of the submission and any other by its name', () => {
    expect(seasonLabel('live')).toBe('Live season');
    expect(seasonLabel('showcase')).toBe('Showcase');
    expect(seasonLabel('dev')).toBe('Dev');
  });
});

describe('seasonStatus', () => {
  it('says when a season starts, ends, or that it is over', () => {
    expect(seasonStatus(season, 9_000)).toEqual({ tone: 'warning', text: 'Starts in 16 min 40 s' });
    expect(seasonStatus(season, 10_000)).toEqual({ tone: 'good', text: 'Ends in 2 days' });
    expect(seasonStatus(season, season.seasonEnd)).toEqual({ tone: 'neutral', text: 'Over' });
  });
});
