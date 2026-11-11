import { describe, expect, it } from 'vitest';

import { confirmationText } from './settings-text.ts';

describe('confirmationText', () => {
  it('says that the gas goes back first when there is some worth returning', () => {
    expect(confirmationText('end', true)).toBe(
      'The unused gas goes back to your wallet first. Then your wallet signs to switch the key off, and this browser forgets it. To play again, your wallet sets up a new session key.',
    );
    expect(confirmationText('forget', true)).toBe(
      'The unused gas goes back to your wallet first. Then this browser forgets the key. To play again, your wallet sets up a new session key.',
    );
  });

  it('starts with the step itself when there is no gas worth returning', () => {
    expect(confirmationText('end', false)).toBe(
      'Your wallet signs to switch the key off, and this browser forgets it. To play again, your wallet sets up a new session key.',
    );
    expect(confirmationText('forget', false)).toBe(
      'This browser forgets the key. To play again, your wallet sets up a new session key.',
    );
  });
});
