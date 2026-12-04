/**
 * The clock the living world shows: smooth, never backwards, one source for the sky, the sun,
 * the street lamps, the animals, the weather, and the HUD clock.
 *
 * The time of day belongs to the chain clock (`clock.ts`), but the client only learns that clock
 * in coarse, noisy readings: a local node's pending block gives a whole second that wobbles by
 * one between reads, a real network's latest block lags its slot, a development node can be moved
 * forward by hours (`evm_increaseTime`, a fast forwarding bot), and a sleeping tab or a machine
 * that slept wakes up far behind. Showing those readings directly makes the sky and the clock
 * stall, step, and jump. This clock instead runs on the monotonic frame clock
 * (`performance.now()`) at one chain second per real second (one in game minute per real second)
 * and is steered toward the chain:
 *
 * - The reference is the chain time the caller trusts (the browser clock plus the chain offset).
 *   It is anchored once and then advanced on the monotonic clock; it is anchored again only when
 *   the trusted time moves away from it by more than `REANCHOR_TOLERANCE_SECONDS`, so the one
 *   second wobble of the readings never reaches the screen.
 * - A small drift is slewed away: the shown time runs slightly fast or slow, closing the gap with
 *   a time constant of `SLEW_SECONDS`, at most `SMALL_SLEW` faster or slower than real time.
 * - A drift ahead of the shown time is closed in one step only while nobody sees it (the tab is
 *   hidden, the loading screen covers the world, or no frame was drawn for
 *   `UNWATCHED_GAP_SECONDS`). While the world is on screen a large drift (over
 *   `LARGE_DRIFT_SECONDS`) is slewed faster, up to `LARGE_SLEW_AHEAD`: a short time lapse.
 * - Once the world was on screen the shown time never moves backwards: a reference behind the
 *   shown time only slows the clock, never below `MIN_RATE` of real time. Before that (behind the
 *   first loading screen, while the first chain reading replaces the browser clock) it follows
 *   the reference either way.
 *
 * It is presentation only: on chain actions never read it, and nothing confidential enters it
 * (CLAUDE.md section 9). The badges that depend on the time of day (Night Owl, Rainmaker) read
 * the block times of the player's own casts through the same rules in `clock.ts` and
 * `weather.ts`, which this clock converges to.
 */

/** The trusted time may wander this far from the anchored reference before it is anchored again. */
export const REANCHOR_TOLERANCE_SECONDS = 2;
/** Time constant of the slew: a drift shrinks to about a third over this many real seconds. */
export const SLEW_SECONDS = 30;
/** A small drift runs the clock at most this share faster or slower than real time. */
export const SMALL_SLEW = 0.25;
/** A drift over this many chain seconds (one and a half in game hours) is large. */
export const LARGE_DRIFT_SECONDS = 90;
/** A large drift ahead runs the clock at most this share faster than real time while visible. */
export const LARGE_SLEW_AHEAD = 1;
/** The clock never runs slower than this share of real time: it never stops, never goes back. */
export const MIN_RATE = 0.5;
/**
 * No read for this many real seconds means nobody watched the clock move (a throttled or sleeping
 * tab): the next read may close a drift at once, as if the world were hidden.
 */
export const UNWATCHED_GAP_SECONDS = 5;

/** One read of the clock. */
export interface ClockRead {
  /** The monotonic clock now, in milliseconds (`performance.now()`). */
  readonly nowMs: number;
  /** The chain time the caller trusts now, in seconds, sub second precise. */
  readonly trusted: number;
  /** True when nobody sees the world (hidden tab, loading screen): a drift ahead may close at once. */
  readonly unseen: boolean;
}

/** The state of a smooth clock, for a dev overlay and tests. */
export interface SmoothClockState {
  /** The time shown at the last read, in chain seconds. */
  readonly shown: number;
  /** The anchored reference at the last read, in chain seconds. */
  readonly reference: number;
  /** Reference minus shown, in chain seconds: positive when the shown time is behind. */
  readonly drift: number;
  /** The rate the last step ran at, as a share of real time. */
  readonly rate: number;
}

/** A clock steered toward a trusted time without steps or reversals. See the module comment. */
export class SmoothClock {
  private anchorTime = 0;
  private anchorMs = 0;
  private shownTime = 0;
  private lastMs = 0;
  private lastRate = 1;
  private started = false;
  /** True once a read was made with the world on screen. */
  private seen = false;

  /** Forgets everything: the next read shows the trusted time at once. */
  reset(): void {
    this.started = false;
    this.seen = false;
    this.lastRate = 1;
  }

  /** The time to show now, in chain seconds. */
  read({ nowMs, trusted, unseen }: ClockRead): number {
    if (!this.started) {
      this.started = true;
      this.anchorTime = trusted;
      this.anchorMs = nowMs;
      this.shownTime = trusted;
      this.lastMs = nowMs;
      this.lastRate = 1;
      return this.shownTime;
    }

    // The monotonic clock never runs back; a caller that reads with an older time gets now.
    const dt = Math.max(0, nowMs - this.lastMs) / 1_000;
    this.lastMs = Math.max(this.lastMs, nowMs);

    let reference = this.anchorTime + (this.lastMs - this.anchorMs) / 1_000;
    if (Math.abs(trusted - reference) > REANCHOR_TOLERANCE_SECONDS) {
      this.anchorTime = trusted;
      this.anchorMs = this.lastMs;
      reference = trusted;
    }

    const free = this.shownTime + dt;
    const drift = reference - free;
    // Before the world was ever on screen (behind the first loading screen, while the first
    // chain reading replaces the browser clock) the shown time may still move either way.
    const firstSight = unseen && !this.seen;
    if (!unseen) this.seen = true;
    if ((drift > 0 && (unseen || dt > UNWATCHED_GAP_SECONDS)) || (firstSight && drift !== 0)) {
      this.shownTime = reference;
      this.lastRate = 1;
      return this.shownTime;
    }
    if (dt === 0) return this.shownTime;

    const large = Math.abs(drift) > LARGE_DRIFT_SECONDS;
    const ahead = large ? LARGE_SLEW_AHEAD : SMALL_SLEW;
    const behind = large ? 1 - MIN_RATE : Math.min(SMALL_SLEW, 1 - MIN_RATE);
    // The share of the drift closed in `dt`, never more than all of it.
    const wanted = drift * (1 - Math.exp(-dt / SLEW_SECONDS));
    const correction = Math.min(ahead * dt, Math.max(-behind * dt, wanted));
    this.shownTime = free + correction;
    this.lastRate = 1 + correction / dt;
    return this.shownTime;
  }

  /** What the clock knows after its last read. */
  state(): SmoothClockState {
    const reference = this.anchorTime + (this.lastMs - this.anchorMs) / 1_000;
    return {
      shown: this.shownTime,
      reference,
      drift: reference - this.shownTime,
      rate: this.lastRate,
    };
  }
}
