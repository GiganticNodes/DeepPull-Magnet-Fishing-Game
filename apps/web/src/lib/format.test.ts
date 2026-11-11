import { describe, expect, it } from 'vitest';

import { formatCoins, formatDuration, formatWeight, shortAddress } from './format.ts';

describe('formatCoins', () => {
  it('groups thousands', () => {
    expect(formatCoins(0n)).toBe('0');
    expect(formatCoins(50n)).toBe('50');
    expect(formatCoins(107_400n)).toBe('107,400');
  });
});

describe('formatWeight', () => {
  it('uses grams below one kilogram and kilograms from there on', () => {
    expect(formatWeight(50)).toBe('50 g');
    expect(formatWeight(1_200)).toBe('1.2 kg');
    expect(formatWeight(2_000)).toBe('2 kg');
    expect(formatWeight(700_000)).toBe('700 kg');
  });
});

describe('formatDuration', () => {
  it('shows the two largest units', () => {
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(60)).toBe('1 min');
    expect(formatDuration(125)).toBe('2 min 5 s');
    expect(formatDuration(3_600)).toBe('1 h');
    expect(formatDuration(5_400)).toBe('1 h 30 min');
    expect(formatDuration(86_400)).toBe('1 day');
    expect(formatDuration(30 * 86_400 - 3_600)).toBe('29 days 23 h');
    expect(formatDuration(7 * 86_400)).toBe('7 days');
  });

  it('rounds up, so a countdown never shows zero too early', () => {
    expect(formatDuration(0.2)).toBe('1 s');
    expect(formatDuration(-3)).toBe('0 s');
  });
});

describe('shortAddress', () => {
  it('keeps the first six and the last four characters', () => {
    expect(shortAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8')).toBe('0x7099...79C8');
    expect(shortAddress('0x1234')).toBe('0x1234');
  });
});
