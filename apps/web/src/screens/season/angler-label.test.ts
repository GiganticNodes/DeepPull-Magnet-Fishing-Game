import { describe, expect, it } from 'vitest';

import { anglerLabel, sameAddress } from './angler-label.ts';

const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

describe('anglerLabel', () => {
  it('names an angler by registration place and short address', () => {
    expect(anglerLabel(BOB, 1, ALICE)).toBe('#2 0x3C44...93BC');
  });

  it('marks the connected wallet, whatever the letter case', () => {
    expect(anglerLabel(ALICE, 0, ALICE.toLowerCase())).toBe('#1 0x7099...79C8 (you)');
  });
});

describe('sameAddress', () => {
  it('compares addresses without their letter case', () => {
    expect(sameAddress(ALICE, ALICE.toLowerCase())).toBe(true);
    expect(sameAddress(ALICE, BOB)).toBe(false);
  });
});
