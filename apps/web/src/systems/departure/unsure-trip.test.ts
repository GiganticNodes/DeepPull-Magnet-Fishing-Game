import { afterEach, describe, expect, it, vi } from 'vitest';

import { useWorldStore } from '../../state/world-store.ts';
import { holdUnsureTrip, tripMayLand, watchUnsureTrip, type UnsureTripIo } from './unsure-trip.ts';

const HASH = `0x${'22'.repeat(32)}` as const;

afterEach(() => {
  vi.useRealTimers();
  useWorldStore.getState().reset();
});

describe('tripMayLand', () => {
  it('is true for a sent trip whose wait ended without an answer', () => {
    const stalled = { code: 'Unknown', message: 'It may still be mined later.' };
    expect(tripMayLand({ phase: 'failed', hash: HASH, failure: stalled })).toBe(true);
    expect(tripMayLand({ phase: 'failed', hash: HASH, failure: undefined })).toBe(true);
  });

  it('is false for a refusal by a rule or the wallet, or a trip never sent', () => {
    const rule = { code: 'NotArrived', message: 'You are still on the road.' };
    expect(tripMayLand({ phase: 'failed', hash: HASH, failure: rule })).toBe(false);
    const rejected = { code: 'Rejected', message: 'You said no in the wallet.' };
    expect(tripMayLand({ phase: 'failed', hash: HASH, failure: rejected })).toBe(false);
    const unsent = { code: 'Unknown', message: 'fetch failed' };
    expect(tripMayLand({ phase: 'failed', hash: undefined, failure: unsent })).toBe(false);
    expect(tripMayLand({ phase: 'done', hash: HASH, failure: undefined })).toBe(false);
  });
});

function io(receipts: (UnsureTripIo['receipt'] extends () => Promise<infer R> ? R : never)[]) {
  let clock = 0;
  let settled = false;
  const reads = [...receipts];
  const value: UnsureTripIo & { settle: () => void } = {
    receipt: () => Promise.resolve(reads.shift()),
    settled: () => settled,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    now: () => clock,
    settle: () => {
      settled = true;
    },
  };
  return value;
}

describe('watchUnsureTrip', () => {
  it('ends when the receipt shows the trip mined or reverted', async () => {
    expect(await watchUnsureTrip(io([undefined, undefined, { status: 'success' }]))).toBe('mined');
    expect(await watchUnsureTrip(io([{ status: 'reverted' }]))).toBe('reverted');
  });

  it('ends when the world already took the trip from the profile', async () => {
    const watch = io([]);
    watch.settle();
    expect(await watchUnsureTrip(watch)).toBe('landed');
  });

  it('gives up after its limit', async () => {
    expect(await watchUnsureTrip(io([]), 20_000, 5_000)).toBe('gone');
  });
});

describe('holdUnsureTrip', () => {
  it('keeps the request while it watches, so the world never drives the trip', async () => {
    vi.useFakeTimers();
    useWorldStore.getState().setHereRequest(2, 'road');
    let mined = false;
    const held = holdUnsureTrip(2, () =>
      Promise.resolve(mined ? { status: 'success' as const } : undefined),
    );
    await vi.advanceTimersByTimeAsync(12_000);
    expect(useWorldStore.getState().hereRequest).toBe(2);
    mined = true;
    await vi.advanceTimersByTimeAsync(6_000);
    await expect(held).resolves.toBe(true);
    expect(useWorldStore.getState().hereRequest).toBe(2);
  });

  it('says the trip did not land when its receipt shows a revert', async () => {
    useWorldStore.getState().setHereRequest(3);
    await expect(holdUnsureTrip(3, () => Promise.resolve({ status: 'reverted' }))).resolves.toBe(
      false,
    );
  });
});
