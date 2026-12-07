import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CONTEXT_RESTORE_GRACE_MS, ContextLossWatch } from './context-loss.ts';

describe('a lost WebGL context (bug 149)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says nothing when the context comes back within the grace', () => {
    const giveUp = vi.fn();
    const watch = new ContextLossWatch(giveUp);
    watch.lost();
    expect(watch.waiting).toBe(true);
    vi.advanceTimersByTime(CONTEXT_RESTORE_GRACE_MS - 1);
    watch.restored();
    vi.advanceTimersByTime(CONTEXT_RESTORE_GRACE_MS * 2);
    expect(giveUp).not.toHaveBeenCalled();
    expect(watch.waiting).toBe(false);
  });

  it('gives up once when the context stays lost', () => {
    const giveUp = vi.fn();
    const watch = new ContextLossWatch(giveUp);
    watch.lost();
    // A second loss event does not restart the grace.
    vi.advanceTimersByTime(CONTEXT_RESTORE_GRACE_MS / 2);
    watch.lost();
    vi.advanceTimersByTime(CONTEXT_RESTORE_GRACE_MS / 2);
    expect(giveUp).toHaveBeenCalledTimes(1);
    watch.lost();
    vi.advanceTimersByTime(CONTEXT_RESTORE_GRACE_MS * 2);
    expect(giveUp).toHaveBeenCalledTimes(1);
  });

  it('starts a new grace for a later loss after a restore', () => {
    const giveUp = vi.fn();
    const watch = new ContextLossWatch(giveUp);
    watch.lost();
    watch.restored();
    watch.lost();
    vi.advanceTimersByTime(CONTEXT_RESTORE_GRACE_MS);
    expect(giveUp).toHaveBeenCalledTimes(1);
  });

  it('never reports after the host is gone', () => {
    const giveUp = vi.fn();
    const watch = new ContextLossWatch(giveUp);
    watch.lost();
    watch.dispose();
    watch.lost();
    vi.advanceTimersByTime(CONTEXT_RESTORE_GRACE_MS * 2);
    expect(giveUp).not.toHaveBeenCalled();
  });
});
