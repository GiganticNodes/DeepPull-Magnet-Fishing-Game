import { describe, expect, it } from 'vitest';

import { chainNow, secondsUntil, syncClock } from './time.ts';

describe('chain clock on a real network', () => {
  it('uses the browser clock until the chain was read', () => {
    expect(chainNow(undefined, 1_000)).toBe(1_000);
  });

  it('learns from the block that was seen soonest', () => {
    // Blocks carry the wall clock time of their slot. The first one is seen 9 seconds late.
    let clock = syncClock(undefined, { latest: 1_000, next: undefined }, 1_009);
    expect(clock.offset).toBe(-9);
    // The next one is seen 1 second after its slot: a better reading.
    clock = syncClock(clock, { latest: 1_012, next: undefined }, 1_013);
    expect(clock.offset).toBe(-1);
    // A block seen late again does not make the clock worse.
    clock = syncClock(clock, { latest: 1_024, next: undefined }, 1_034);
    expect(clock.offset).toBe(-1);
    expect(chainNow(clock, 1_040)).toBe(1_039);
  });

  it('corrects a browser clock that runs behind or ahead', () => {
    const behind = syncClock(undefined, { latest: 5_000, next: undefined }, 4_700);
    expect(chainNow(behind, 4_710)).toBe(5_010);
    const ahead = syncClock(undefined, { latest: 5_000, next: undefined }, 5_300);
    expect(chainNow(ahead, 5_310)).toBe(5_010);
  });

  it('starts over when the browser clock is set forward', () => {
    const clock = syncClock(undefined, { latest: 1_000, next: undefined }, 1_001);
    const afterJump = syncClock(clock, { latest: 1_012, next: undefined }, 4_613);
    expect(afterJump.offset).toBe(-3_601);
    expect(chainNow(afterJump, 4_620)).toBe(1_019);
  });

  it('never runs behind the latest block', () => {
    const clock = syncClock(undefined, { latest: 1_000, next: undefined }, 1_600);
    expect(chainNow(clock, 1_590)).toBe(1_000);
  });
});

describe('chain clock on a local node', () => {
  it('takes the time of the next block as the node reports it', () => {
    // The node runs 42 seconds ahead of the wall clock, and its last block is old.
    const clock = syncClock(undefined, { latest: 900, next: 1_042 }, 1_000);
    expect(clock).toEqual({ offset: 42, latest: 900 });
    expect(chainNow(clock, 1_010)).toBe(1_052);
  });

  it('follows the node when its offset changes', () => {
    const clock = syncClock(undefined, { latest: 900, next: 1_042 }, 1_000);
    expect(syncClock(clock, { latest: 1_050, next: 1_055 }, 1_050).offset).toBe(5);
  });
});

describe('secondsUntil', () => {
  it('counts down to a deadline and stops at zero', () => {
    expect(secondsUntil(1_036n, 1_000)).toBe(36);
    expect(secondsUntil(1_000, 1_000)).toBe(0);
    expect(secondsUntil(900, 1_000)).toBe(0);
  });
});
