import { describe, expect, it } from 'vitest';

import { describeError, shortAddress, walletLogger } from '../src/log.ts';

describe('describeError', () => {
  it('drops URLs, which can carry an RPC key', () => {
    const error = new Error('HTTP request failed at https://sepolia.example/v3/0123456789abcdef.');
    expect(describeError(error)).toBe('Error: HTTP request failed at <url>');
  });

  it('keeps the first line only and prefers a short message', () => {
    const error = Object.assign(new Error('Long story\nURL: http://127.0.0.1:8545'), {
      shortMessage: 'Request failed.',
    });
    expect(describeError(error)).toBe('Error: Request failed.');
    expect(describeError(new TypeError('first\nsecond'))).toBe('TypeError: first');
    expect(describeError('a string')).toBe('Unknown error');
  });
});

describe('walletLogger', () => {
  it('prefixes every line with the time and the short wallet address', () => {
    const lines: string[] = [];
    const log = walletLogger('0x1234567890abcdef1234567890abcdef12345678', (line) => {
      lines.push(line);
    });
    log.info('cast');
    log.warn('slow');
    expect(shortAddress('0x1234567890abcdef1234567890abcdef12345678')).toBe('0x1234..5678');
    expect(lines[0]).toMatch(/^\d\d:\d\d:\d\d 0x1234\.\.5678 {2}cast$/);
    expect(lines[1]).toMatch(/warning: slow$/);
  });
});
