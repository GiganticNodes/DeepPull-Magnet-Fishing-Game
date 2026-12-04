import { describe, expect, it } from 'vitest';

import { LoadTracker, loadTrackerOf } from './load-tracker.ts';

/** A promise and the functions that settle it. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('LoadTracker', () => {
  it('counts loads from start to settle', async () => {
    const tracker = new LoadTracker();
    const a = deferred<string>();
    const b = deferred<string>();
    tracker.track('/a.glb', a.promise);
    tracker.track('/b.glb', b.promise);
    expect(tracker.counts()).toEqual({
      started: 2,
      settled: 0,
      pending: ['/a.glb', '/b.glb'],
      failed: [],
    });
    a.resolve('ok');
    await flush();
    expect(tracker.settled).toBe(1);
    expect(tracker.counts().pending).toEqual(['/b.glb']);
    b.resolve('ok');
    await flush();
    expect(tracker.counts()).toEqual({ started: 2, settled: 2, pending: [], failed: [] });
  });

  it('keeps failed loads by URL: rejected, or resolved to what counts as a failure', async () => {
    const tracker = new LoadTracker();
    const rejected = deferred<number>();
    const empty = deferred<number | undefined>();
    rejected.promise.catch(() => undefined);
    tracker.track('/gone.json', rejected.promise);
    tracker.track('/broken.glb', empty.promise, (value) => value === undefined);
    rejected.reject(new Error('404'));
    empty.resolve(undefined);
    await flush();
    expect(tracker.counts().failed).toEqual(['/gone.json', '/broken.glb']);
    expect(tracker.settled).toBe(2);
  });

  it('keeps one tracker per application', () => {
    const app = {};
    expect(loadTrackerOf(app)).toBe(loadTrackerOf(app));
    expect(loadTrackerOf({})).not.toBe(loadTrackerOf(app));
  });
});
