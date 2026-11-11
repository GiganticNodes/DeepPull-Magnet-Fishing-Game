import { describe, expect, it } from 'vitest';

import { count, describeError } from '../src/output.ts';

const RPC = 'https://sepolia.example/v3/0123456789abcdef';
const KEY = `0x${'5a'.repeat(32)}`;

describe('describeError', () => {
  it('names a contract error', () => {
    const error = Object.assign(new Error('execution reverted'), {
      cause: { name: 'ContractFunctionRevertedError', data: { errorName: 'SeasonNotOver' } },
    });
    expect(describeError(error, [RPC])).toBe('The contract refused the call with SeasonNotOver.');
  });

  it('prefers the short message of viem, which leaves the request out', () => {
    const error = Object.assign(new Error(`HTTP request failed.\n\nURL: ${RPC}`), {
      shortMessage: 'HTTP request failed.',
    });
    expect(describeError(error, [RPC])).toBe('HTTP request failed.');
  });

  it('blanks out every secret it is given', () => {
    const error = new Error(`Could not reach ${RPC} with ${KEY}`);
    const text = describeError(error, [RPC, KEY, undefined]);
    expect(text).not.toContain(RPC);
    expect(text).not.toContain(KEY);
    expect(text).toBe('Could not reach [redacted] with [redacted]');
  });

  it('copes with things that are not errors', () => {
    expect(describeError('text', [])).toBe('Unknown error.');
    expect(describeError({}, [])).toBe('Unknown error.');
  });
});

describe('count', () => {
  it('groups thousands', () => {
    expect(count(1_234_567n)).toBe('1,234,567');
    expect(count(12)).toBe('12');
  });
});
