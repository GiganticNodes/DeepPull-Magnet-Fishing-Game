import { describe, expect, it, vi } from 'vitest';

import { FRESH_HANDLE_RETRY, isWorthRetrying, retrying } from '../src/index.ts';

/** An action that fails a number of times before it succeeds. */
function flaky(failures: number, error: Error = new Error('not ready')) {
  let calls = 0;
  return vi.fn(() => {
    calls += 1;
    return calls <= failures ? Promise.reject(error) : Promise.resolve('value');
  });
}

describe('retrying', () => {
  it('returns at once when the first run succeeds', async () => {
    const wait = vi.fn(() => Promise.resolve());
    const run = flaky(0);
    await expect(retrying(run, { attempts: 3, delayMs: 100, wait })).resolves.toBe('value');
    expect(run).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it('waits twice as long before every further run', async () => {
    const wait = vi.fn(() => Promise.resolve());
    const run = flaky(3);
    await expect(retrying(run, { attempts: 5, delayMs: 100, wait })).resolves.toBe('value');
    expect(run).toHaveBeenCalledTimes(4);
    expect(wait.mock.calls).toEqual([[100], [200], [400]]);
  });

  it('throws the last error once the attempts are used up', async () => {
    const wait = vi.fn(() => Promise.resolve());
    const run = flaky(5);
    await expect(retrying(run, { attempts: 3, delayMs: 100, wait })).rejects.toThrow('not ready');
    expect(run).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it('gives up at once on an error another run cannot fix', async () => {
    const wait = vi.fn(() => Promise.resolve());
    const run = flaky(5);
    await expect(
      retrying(run, { attempts: 3, delayMs: 100, wait, retryable: () => false }),
    ).rejects.toThrow('not ready');
    expect(run).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });
});

describe('fresh handle policy', () => {
  it('asks again for about 45 seconds', () => {
    let total = 0;
    let delay = FRESH_HANDLE_RETRY.delayMs;
    for (let pause = 1; pause < FRESH_HANDLE_RETRY.attempts; pause += 1) {
      total += delay;
      delay *= 2;
    }
    expect(total).toBe(46_500);
  });

  it('leaves signer and permit problems to the player', () => {
    const named = (name: string): Error => Object.assign(new Error('x'), { name });
    expect(isWorthRetrying(named('SigningRejectedError'))).toBe(false);
    expect(isWorthRetrying(named('SignerNotConfiguredError'))).toBe(false);
    expect(isWorthRetrying(named('WalletNotConnectedError'))).toBe(false);
    expect(isWorthRetrying(named('DecryptionFailedError'))).toBe(true);
    expect(isWorthRetrying('timeout')).toBe(true);
  });
});
