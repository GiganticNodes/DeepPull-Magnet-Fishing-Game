import { describe, expect, it } from 'vitest';

import { creditsMarkdownFrom, parseCredits, segmentText } from './credits.ts';

const TABLE = [
  '| Asset | Used for | Source | License |',
  '| --- | --- | --- | --- |',
  '| Rock pack | Quarry rocks | [Poly Haven](https://polyhaven.com) | CC0 1.0 |',
].join('\n');

describe('creditsMarkdownFrom', () => {
  it('returns the text of the matched file', () => {
    expect(creditsMarkdownFrom({ '../../../../../CREDITS.md': TABLE })).toBe(TABLE);
  });

  it('returns an empty string when the file is absent', () => {
    expect(creditsMarkdownFrom({})).toBe('');
  });

  it('gives an empty credits list for a missing file', () => {
    expect(parseCredits(creditsMarkdownFrom({}))).toEqual([]);
  });

  it('gives the rows of a present file', () => {
    const credits = parseCredits(creditsMarkdownFrom({ 'CREDITS.md': TABLE }));
    expect(credits.map((credit) => segmentText(credit.asset))).toEqual(['Rock pack']);
  });
});
