import { beforeEach, describe, expect, it } from 'vitest';

import type { TransactionPhase } from '../chain/transaction-machine.ts';
import {
  FINISHED_VISIBLE_MS,
  chipActivity,
  isAnyRunning,
  isTripRunning,
  nextExpiry,
  useActivityStore,
} from './activity-store.ts';

function report(id: string, action: string, phase: TransactionPhase, now: number): void {
  useActivityStore.getState().report(id, { action, phase }, now);
}

function activities() {
  return useActivityStore.getState().activities;
}

beforeEach(() => {
  useActivityStore.setState({ activities: [] });
});

describe('activity store', () => {
  it('follows one machine through its phases and keeps the time of the last change', () => {
    report('a', 'cast', 'preparing', 1_000);
    report('a', 'cast', 'pending', 1_500);
    expect(activities()).toEqual([{ id: 'a', action: 'cast', phase: 'pending', since: 1_500 }]);
    report('a', 'cast', 'pending', 1_900);
    expect(activities()[0]?.since).toBe(1_500);
  });

  it('keeps one entry per machine', () => {
    report('a', 'cast', 'pending', 1_000);
    report('b', 'purchase', 'decrypting', 1_200);
    expect(activities().map((activity) => activity.id)).toEqual(['a', 'b']);
  });

  it('drops a machine that goes back to idle', () => {
    report('a', 'cast', 'failed', 1_000);
    useActivityStore.getState().report('a', { action: undefined, phase: 'idle' }, 1_100);
    expect(activities()).toEqual([]);
  });

  it('drops a finished action after a few seconds and keeps the running ones', () => {
    report('a', 'cast', 'done', 1_000);
    report('b', 'sell', 'failed', 2_000);
    report('c', 'travel', 'pending', 0);
    useActivityStore.getState().prune(1_000 + FINISHED_VISIBLE_MS - 1);
    expect(activities().map((activity) => activity.id)).toEqual(['a', 'b', 'c']);
    useActivityStore.getState().prune(1_000 + FINISHED_VISIBLE_MS);
    expect(activities().map((activity) => activity.id)).toEqual(['b', 'c']);
    // A report prunes too.
    report('d', 'scan', 'preparing', 2_000 + FINISHED_VISIBLE_MS);
    expect(activities().map((activity) => activity.id)).toEqual(['c', 'd']);
  });

  it('starts a new action of the same machine afresh', () => {
    report('a', 'cast', 'done', 1_000);
    report('a', 'sell', 'preparing', 1_200);
    expect(activities()).toEqual([{ id: 'a', action: 'sell', phase: 'preparing', since: 1_200 }]);
  });
});

describe('chipActivity', () => {
  it('shows nothing when nothing runs', () => {
    expect(chipActivity([], 1_000)).toBeUndefined();
  });

  it('shows the newest running action', () => {
    report('a', 'cast', 'decrypting', 1_000);
    report('b', 'purchase', 'pending', 1_400);
    report('c', 'open', 'done', 1_600);
    expect(chipActivity(activities(), 1_700)?.id).toBe('b');
    report('a', 'cast', 'done', 1_800);
    expect(chipActivity(activities(), 1_900)?.id).toBe('b');
  });

  it('shows the newest finished action for a few seconds when nothing runs', () => {
    report('a', 'cast', 'done', 1_000);
    report('b', 'sell', 'failed', 1_500);
    expect(chipActivity(activities(), 2_000)?.id).toBe('b');
    expect(chipActivity(activities(), 1_500 + FINISHED_VISIBLE_MS - 1)?.id).toBe('b');
    expect(chipActivity(activities(), 1_500 + FINISHED_VISIBLE_MS)).toBeUndefined();
  });
});

describe('isAnyRunning', () => {
  it('is true while an action has not finished', () => {
    expect(isAnyRunning([])).toBe(false);
    report('a', 'cast', 'done', 1_000);
    expect(isAnyRunning(activities())).toBe(false);
    report('b', 'sell', 'awaitingSignature', 1_100);
    expect(isAnyRunning(activities())).toBe(true);
  });
});

describe('nextExpiry', () => {
  it('is the moment the earliest finished action leaves the chip', () => {
    expect(nextExpiry([])).toBeUndefined();
    report('a', 'cast', 'pending', 500);
    expect(nextExpiry(activities())).toBeUndefined();
    report('b', 'sell', 'done', 2_000);
    report('c', 'open', 'failed', 1_000);
    expect(nextExpiry(activities())).toBe(1_000 + FINISHED_VISIBLE_MS);
  });
});

describe('trips and reasons in the chip', () => {
  it('keeps the reason of a failure for the chip', () => {
    useActivityStore.getState().report(
      'a',
      {
        action: 'sell',
        phase: 'failed',
        failure: { code: 'NotInTown', message: 'You have to be in Town for this.' },
      },
      1_000,
    );
    expect(activities()[0]?.reason).toBe('You have to be in Town for this.');
  });

  it('tells when a trip of the player has not finished', () => {
    report('a', 'cast', 'pending', 1_000);
    expect(isTripRunning(activities())).toBe(false);
    report('b', 'travel', 'pending', 1_000);
    expect(isTripRunning(activities())).toBe(true);
    report('b', 'travel', 'done', 1_200);
    expect(isTripRunning(activities())).toBe(false);
  });

  it('settles a pending trip from the profile until its machine starts again', () => {
    report('b', 'travel', 'pending', 1_000);
    useActivityStore.getState().settleTrips(1_500);
    expect(activities()).toEqual([{ id: 'b', action: 'travel', phase: 'done', since: 1_500 }]);
    report('b', 'travel', 'failed', 1_600);
    expect(activities()[0]?.phase).toBe('done');
    report('b', 'travel', 'preparing', 9_000);
    expect(activities()[0]?.phase).toBe('preparing');
  });
});
