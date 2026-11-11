import { describe, expect, it } from 'vitest';

import { EMPTY_HANDLE, clearBoolean, clearInteger, isEmptyHandle } from '../src/index.ts';

describe('empty handle', () => {
  it('is 32 zero bytes', () => {
    expect(EMPTY_HANDLE).toBe(`0x${'00'.repeat(32)}`);
    expect(isEmptyHandle(EMPTY_HANDLE)).toBe(true);
    expect(isEmptyHandle(`0x${'00'.repeat(31)}01`)).toBe(false);
  });
});

describe('clearInteger', () => {
  it('accepts every number type the SDK may hand back', () => {
    expect(clearInteger(107_400n)).toBe(107_400n);
    expect(clearInteger(6)).toBe(6n);
    expect(clearInteger(true)).toBe(1n);
    expect(clearInteger(false)).toBe(0n);
  });

  it('refuses anything else without repeating the value', () => {
    for (const value of [undefined, '12', 1.5, null, {}]) {
      expect(() => clearInteger(value)).toThrow('A decrypted value is not an integer.');
    }
  });
});

describe('clearBoolean', () => {
  it('accepts booleans and the integers 0 and 1', () => {
    expect(clearBoolean(true)).toBe(true);
    expect(clearBoolean(1n)).toBe(true);
    expect(clearBoolean(1)).toBe(true);
    expect(clearBoolean(false)).toBe(false);
    expect(clearBoolean(0n)).toBe(false);
    expect(clearBoolean(0)).toBe(false);
  });

  it('refuses anything else', () => {
    for (const value of [undefined, 2n, 'true', null]) {
      expect(() => clearBoolean(value)).toThrow(TypeError);
    }
  });
});
