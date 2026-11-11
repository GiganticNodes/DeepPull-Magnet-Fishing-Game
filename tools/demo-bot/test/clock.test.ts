import { describe, expect, it } from 'vitest';

import { sleep } from '../src/clock.ts';

// The fast forward guard is shared with the season scripts and tested in @deeppull/fhe-client
// (test/script-safety.test.ts).

describe('sleep', () => {
  it('ends early when the run is stopped', async () => {
    const controller = new AbortController();
    const pause = sleep(60_000, controller.signal);
    controller.abort(new Error('Stopped.'));
    await expect(pause).rejects.toThrow('Stopped.');
  });

  it('refuses to start once the run is stopped', async () => {
    const controller = new AbortController();
    controller.abort(new Error('Stopped.'));
    await expect(sleep(1, controller.signal)).rejects.toThrow('Stopped.');
  });

  it('resolves after the pause', async () => {
    await expect(sleep(1, new AbortController().signal)).resolves.toBeUndefined();
  });
});
