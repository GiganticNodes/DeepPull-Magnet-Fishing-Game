import { describe, expect, it } from 'vitest';

import {
  LAKEBED_ENTRIES,
  entryWordValue,
  packOutcomeWord,
  unpackOutcomeWord,
} from '../../src/index.ts';

describe('outcome word', () => {
  it('packs code, grams, and value into bits 0 to 7, 8 to 31, and 32 to 55', () => {
    expect(packOutcomeWord({ code: 48, grams: 1_200_000, value: 24_000 })).toBe(
      (24_000n << 32n) | (1_200_000n << 8n) | 48n,
    );
  });

  it('packs an empty cell as zero', () => {
    expect(packOutcomeWord({ code: 0, grams: 0, value: 0 })).toBe(0n);
  });

  it('round trips every catalog entry', () => {
    for (const entry of LAKEBED_ENTRIES) {
      const fields = { code: entry.code, grams: entry.grams, value: entryWordValue(entry) };
      expect(unpackOutcomeWord(packOutcomeWord(fields)), entry.name).toEqual(fields);
    }
  });

  it('round trips the largest value of every field', () => {
    const fields = { code: 255, grams: 2 ** 24 - 1, value: 2 ** 24 - 1 };
    expect(unpackOutcomeWord(packOutcomeWord(fields))).toEqual(fields);
  });

  it('rejects a code that overflows 8 bits', () => {
    expect(() => packOutcomeWord({ code: 256, grams: 0, value: 0 })).toThrow(RangeError);
  });

  it('rejects a weight that overflows 24 bits', () => {
    expect(() => packOutcomeWord({ code: 1, grams: 2 ** 24, value: 0 })).toThrow(RangeError);
  });

  it('rejects a value that overflows 24 bits', () => {
    expect(() => packOutcomeWord({ code: 1, grams: 0, value: 2 ** 24 })).toThrow(RangeError);
  });

  it('rejects a negative or fractional field', () => {
    expect(() => packOutcomeWord({ code: 1, grams: -1, value: 0 })).toThrow(RangeError);
    expect(() => packOutcomeWord({ code: 1, grams: 1.5, value: 0 })).toThrow(RangeError);
  });

  it('rejects a word wider than 56 bits', () => {
    expect(() => unpackOutcomeWord(1n << 56n)).toThrow(RangeError);
    expect(() => unpackOutcomeWord(-1n)).toThrow(RangeError);
  });
});
