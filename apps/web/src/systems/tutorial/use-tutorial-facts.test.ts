import { describe, expect, it } from 'vitest';

import { FIRST_UPGRADE_PRICE, affordsFirstUpgrade } from './use-tutorial-facts.ts';

describe('the moment of the sell cue', () => {
  it('waits for both balances', () => {
    expect(affordsFirstUpgrade(undefined, 10n)).toBeUndefined();
    expect(affordsFirstUpgrade(10n, undefined)).toBeUndefined();
  });

  it('comes when a haul and the coins pay for the first upgrade', () => {
    expect(affordsFirstUpgrade(FIRST_UPGRADE_PRICE - 10n, 10n)).toBe(true);
    expect(affordsFirstUpgrade(FIRST_UPGRADE_PRICE - 11n, 10n)).toBe(false);
  });

  it('never comes without cargo, even when mission coins alone pay for it', () => {
    expect(affordsFirstUpgrade(FIRST_UPGRADE_PRICE * 2n, 0n)).toBe(false);
  });
});
