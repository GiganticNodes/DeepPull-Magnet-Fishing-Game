/**
 * Time helpers. Game deadlines are measured in the time of the chain, in seconds: the
 * timestamp of the block that holds a transaction. The browser has its own clock, which may
 * be wrong, and a development chain may run ahead of every clock, so the client learns the
 * difference from the chain.
 */

/** What the chain says about its time at one moment. */
export interface ClockReading {
  /** Timestamp of the latest block. */
  readonly latest: number;
  /**
   * Timestamp a block mined now would carry. Only a local development node reports it (its
   * pending block). Undefined on a real network.
   */
  readonly next: number | undefined;
}

/** The clock of the chain as the client knows it. */
export interface ChainClock {
  /** Seconds to add to the browser clock to get the time of the chain. */
  readonly offset: number;
  /** The latest block timestamp seen. The chain is never earlier than that. */
  readonly latest: number;
}

/**
 * A reading that is this much lower than the known offset means the browser clock was set
 * forward, not that a block was seen late.
 */
const CLOCK_JUMP_SECONDS = 120;

/**
 * Takes a new reading into account.
 *
 * A real network stamps a block with the wall clock time of its slot, so a block that is seen
 * some seconds after it was produced gives a difference that is too low by those seconds. The
 * highest difference seen is therefore the best one: it comes from the block that was seen
 * soonest. Erring low is the safe side, because the client then waits a moment longer than
 * needed and never sends a move the contract refuses for being early.
 *
 * @param previous What the client knew before, if anything.
 * @param localSeconds The browser clock at the moment of the reading.
 */
export function syncClock(
  previous: ChainClock | undefined,
  reading: ClockReading,
  localSeconds: number,
): ChainClock {
  const observed = (reading.next ?? reading.latest) - localSeconds;
  const latest = Math.max(reading.latest, previous?.latest ?? 0);
  // A local node reports the exact time of its next block: nothing to estimate.
  if (reading.next !== undefined || previous === undefined) return { offset: observed, latest };
  const clockWasSet = previous.offset - observed > CLOCK_JUMP_SECONDS;
  return { offset: clockWasSet ? observed : Math.max(previous.offset, observed), latest };
}

/**
 * The time the next block will carry, as well as the client can tell.
 *
 * @param clock What the client knows about the chain clock. Undefined before the first reading.
 * @param localSeconds The browser clock.
 */
export function chainNow(clock: ChainClock | undefined, localSeconds: number): number {
  return clock === undefined ? localSeconds : Math.max(localSeconds + clock.offset, clock.latest);
}

/** Seconds from `now` until `deadline`, never negative. */
export function secondsUntil(deadline: number | bigint, now: number): number {
  return Math.max(0, Number(deadline) - now);
}
