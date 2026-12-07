import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';

import { hotKept, takeOverShared, watchShared, type SharedTimer } from './hot-keep.ts';

/** Bug 138: module state that outlives a hot update of the development server. */

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('hotKept', () => {
  it('makes the value outside the development server', () => {
    const make = vi.fn(() => ({ n: 1 }));
    expect(hotKept(undefined, 'key', make)).toEqual({ n: 1 });
    expect(hotKept(undefined, 'key', make)).toEqual({ n: 1 });
    expect(make).toHaveBeenCalledTimes(2);
  });

  it('hands the next run of a module the store the first run made', () => {
    const hot = { data: {} };
    const makeStore = () => create<{ focus: number | undefined }>()(() => ({ focus: undefined }));
    const first = hotKept(hot, 'store', makeStore);
    first.setState({ focus: 1 });
    // The hot update runs the module again: the same store, with its state.
    const second = hotKept(hot, 'store', makeStore);
    expect(second).toBe(first);
    expect(second.getState().focus).toBe(1);
  });
});

describe('a shared timer', () => {
  it('runs while anybody watches and stops after the last one', () => {
    const timer: SharedTimer = { users: 0, handle: undefined };
    const look = vi.fn();
    const idle = vi.fn();
    const stopA = watchShared(timer, look, 100, idle);
    const stopB = watchShared(timer, look, 100, idle);
    expect(look).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(300);
    // One interval for both watchers.
    expect(look).toHaveBeenCalledTimes(5);
    stopA();
    stopA();
    expect(timer.users).toBe(1);
    vi.advanceTimersByTime(100);
    expect(look).toHaveBeenCalledTimes(6);
    stopB();
    expect(idle).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(500);
    expect(look).toHaveBeenCalledTimes(6);
  });

  it('is taken over by the new code of a hot updated module, and stopped by the old watcher', () => {
    const hot = { data: {} };
    const oldLook = vi.fn();
    const newLook = vi.fn();
    // The first run: a component starts the watch once, at mount.
    const timer = hotKept<SharedTimer>(hot, 'timer', () => ({ users: 0, handle: undefined }));
    takeOverShared(timer, oldLook, 100);
    const stop = watchShared(timer, oldLook, 100);
    vi.advanceTimersByTime(100);
    expect(oldLook).toHaveBeenCalledTimes(2);
    // The hot update: the module runs again, its effect in the component does not.
    const kept = hotKept<SharedTimer>(hot, 'timer', () => ({ users: 0, handle: undefined }));
    expect(kept).toBe(timer);
    takeOverShared(kept, newLook, 100);
    vi.advanceTimersByTime(300);
    expect(oldLook).toHaveBeenCalledTimes(2);
    expect(newLook).toHaveBeenCalledTimes(3);
    // The component unmounts with the stop function of the first run.
    stop();
    vi.advanceTimersByTime(300);
    expect(newLook).toHaveBeenCalledTimes(3);
    expect(kept.handle).toBeUndefined();
  });

  it('starts nothing on a first run nobody watches yet', () => {
    const timer: SharedTimer = { users: 0, handle: undefined };
    const look = vi.fn();
    takeOverShared(timer, look, 100);
    vi.advanceTimersByTime(500);
    expect(look).not.toHaveBeenCalled();
    expect(timer.handle).toBeUndefined();
  });
});
