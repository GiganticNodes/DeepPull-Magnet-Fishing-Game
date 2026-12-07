import { beforeEach, describe, expect, it } from 'vitest';

import { fishingBusy, resetFishing, useFishingStore, type FishingCast } from './fishing-store.ts';
import { releaseSeconds } from './rig-stage.ts';

function cast(overrides: Partial<FishingCast> = {}): FishingCast {
  return {
    lakeId: 1,
    cell: 13,
    landing: { x: 0, z: 10 },
    startedAt: 0,
    distance: 10,
    tool: 1,
    phase: 'pending',
    reached: { preparing: 0, pending: 10 },
    view: undefined,
    failure: undefined,
    ...overrides,
  };
}

describe('the fishing store', () => {
  beforeEach(() => {
    resetFishing();
  });

  it('enters and leaves a lake, keeping the magnet chosen', () => {
    const store = useFishingStore.getState();
    store.chooseTool(2);
    store.enter(1, 100);
    expect(useFishingStore.getState()).toMatchObject({ lakeId: 1, enteredAt: 100, tool: 2 });
    store.enter(1, 900);
    expect(useFishingStore.getState().enteredAt).toBe(100);
    store.leave();
    expect(useFishingStore.getState()).toMatchObject({ lakeId: undefined, tool: 2 });
  });

  it('hands a throw and an entry request over once', () => {
    const store = useFishingStore.getState();
    const request = { aim: { heading: 0, distance: 8 }, cell: 13, landing: { x: 0, z: 8 }, at: 5 };
    store.requestThrow(request);
    expect(store.takeThrowRequest()).toBe(request);
    expect(store.takeThrowRequest()).toBeUndefined();
    store.requestEntry(3);
    expect(store.takeEntryRequest()).toBe(3);
    expect(store.takeEntryRequest()).toBeUndefined();
  });

  it('keeps the same blocker and gear without a new state', () => {
    const store = useFishingStore.getState();
    store.setBlocker({ kind: 'offGrid' });
    const before = useFishingStore.getState();
    store.setBlocker({ kind: 'offGrid' });
    expect(useFishingStore.getState()).toBe(before);
    store.setGear({ tool: 1, level: 2 });
    const geared = useFishingStore.getState();
    store.setGear({ tool: 1, level: 2 });
    expect(useFishingStore.getState()).toBe(geared);
  });

  it('keeps the shore cell the angler casts from, and the last push against the reach', () => {
    const store = useFishingStore.getState();
    store.setAnchorCell(60);
    expect(useFishingStore.getState().overlay.anchorCell).toBe(60);
    const anchored = useFishingStore.getState();
    store.setAnchorCell(60);
    expect(useFishingStore.getState()).toBe(anchored);

    store.pushReach(2, 1_000);
    expect(useFishingStore.getState().reachPush).toEqual({ needed: 2, at: 1_000 });
    // Held at the edge frame after frame: refreshed a few times a second, not every frame.
    store.pushReach(2, 1_100);
    expect(useFishingStore.getState().reachPush).toEqual({ needed: 2, at: 1_000 });
    store.pushReach(2, 1_300);
    expect(useFishingStore.getState().reachPush).toEqual({ needed: 2, at: 1_300 });
    store.pushReach(3, 1_310);
    expect(useFishingStore.getState().reachPush).toEqual({ needed: 3, at: 1_310 });
    store.enter(2, 2_000);
    expect(useFishingStore.getState().reachPush).toBeUndefined();
  });

  it('is busy while a cast is under way or still coming in, and while a tool runs', () => {
    expect(fishingBusy({ cast: undefined, toolBusy: false }, 0)).toBe(false);
    expect(fishingBusy({ cast: undefined, toolBusy: true }, 0)).toBe(true);
    expect(fishingBusy({ cast: cast(), toolBusy: false }, 60_000)).toBe(true);
    // A failed cast keeps the player until its empty line is in.
    const failed = cast({ phase: 'failed', reached: { preparing: 0, failed: 10 } });
    expect(fishingBusy({ cast: failed, toolBusy: false }, releaseSeconds(10) * 1_000)).toBe(true);
    expect(fishingBusy({ cast: failed, toolBusy: false }, 60_000)).toBe(false);
  });
});
