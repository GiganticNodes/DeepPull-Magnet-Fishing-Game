import { describe, expect, it } from 'vitest';

import { FrameLoop } from './frame-loop.ts';

describe('FrameLoop', () => {
  it('runs callbacks from the lowest priority up, in subscription order within one', () => {
    const loop = new FrameLoop<string>();
    const calls: string[] = [];
    loop.subscribe(() => calls.push('scene a'));
    loop.subscribe(() => calls.push('physics'), -50);
    loop.subscribe(() => calls.push('scene b'));
    loop.subscribe(() => calls.push('probe'), -1000);
    loop.run('state', 0.016);
    expect(calls).toEqual(['probe', 'physics', 'scene a', 'scene b']);
  });

  it('passes the state and the frame time', () => {
    const loop = new FrameLoop<{ elapsed: number }>();
    let seen: [number, number] | undefined;
    loop.subscribe((state, delta) => {
      seen = [state.elapsed, delta];
    });
    loop.run({ elapsed: 3 }, 0.02);
    expect(seen).toEqual([3, 0.02]);
  });

  it('removes a callback once, and a callback added during a run waits for the next frame', () => {
    const loop = new FrameLoop<null>();
    const calls: string[] = [];
    let added = false;
    const remove = loop.subscribe(() => {
      calls.push('first');
      if (!added) {
        added = true;
        loop.subscribe(() => calls.push('late'));
      }
    });
    loop.run(null, 0);
    expect(calls).toEqual(['first']);
    loop.run(null, 0);
    expect(calls).toEqual(['first', 'first', 'late']);
    remove();
    remove();
    expect(loop.size).toBe(1);
  });
});
