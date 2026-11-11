import { describe, expect, it } from 'vitest';

import {
  formatCell,
  formatCoins,
  formatDistance,
  formatDuration,
  formatPercent,
  formatWeight,
  shortAddress,
} from './format.ts';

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

describe('formatDistance', () => {
  it('uses meters below one kilometer and kilometers from there on', () => {
    expect(formatDistance(800)).toBe('800 m');
    expect(formatDistance(1_500)).toBe('1.5 km');
    expect(formatDistance(5_000)).toBe('5 km');
  });
});

describe('formatPercent', () => {
  it('rounds a share to a whole percentage and keeps it between 0 and 100', () => {
    expect(formatPercent(0.754)).toBe('75%');
    expect(formatPercent(1)).toBe('100%');
    expect(formatPercent(1.4)).toBe('100%');
    expect(formatPercent(-0.2)).toBe('0%');
  });
});

describe('formatCell', () => {
  it('names a cell by its column letter and its row number', () => {
    expect(formatCell(0)).toBe('A1');
    expect(formatCell(11)).toBe('L1');
    expect(formatCell(12)).toBe('A2');
    expect(formatCell(143)).toBe('L12');
  });
});

describe('shortAddress', () => {
  it('keeps the first six and the last four characters', () => {
    expect(shortAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8')).toBe('0x7099...79C8');
    expect(shortAddress('0x1234')).toBe('0x1234');
  });
});
