import { describe, expect, it } from 'vitest';

import { confirmationText } from './settings-text.ts';

describe('confirmationText', () => {
  it('says that the gas goes back first when there is some worth returning', () => {
    expect(confirmationText('end', true)).toBe(
      'The unused gas goes back first, then your wallet switches the key off for good. Playing again needs a new key.',
    );
    expect(confirmationText('forget', true)).toBe(
      'The unused gas goes back first, then this browser forgets the key. Playing again needs a new key.',
    );
  });

  it('starts with the step itself when there is no gas worth returning', () => {
    expect(confirmationText('end', false)).toBe(
      'Your wallet switches the key off for good. Playing again needs a new key.',
    );
    expect(confirmationText('forget', false)).toBe(
      'This browser forgets the key. Playing again needs a new key.',
    );
  });
});
