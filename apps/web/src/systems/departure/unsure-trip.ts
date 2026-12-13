import { deepPullGameAbi } from '@deeppull/fhe-client';
import type { LocationId } from '@deeppull/game-data';

import type { TransactionState } from '../../chain/transaction-machine.ts';
import { useWorldStore } from '../../state/world-store.ts';

/**
 * A trip whose transaction was sent but whose wait ended without an answer (the network left it
 * in the mempool, `TransactionStalledError`, or a read failed). It may still be mined later. The
 * trip asked for where the player stands (`hereRequest`: a shore, a counter, the departure
 * trigger) then keeps the player where it is until the chain decides: dropping the request at
 * once made the world treat the trip, once mined, as a map trip, and put the player and the
 * vehicle on the road (the car vanished and came back), and it let a press at the shore fish
 * or send a second trip while the first was still on its way. Public facts only.
 */

/** The names of the contract's custom errors: a refusal by a rule, never a trip on its way. */
const CONTRACT_ERRORS: ReadonlySet<string> = new Set(
  deepPullGameAbi.flatMap((item) => (item.type === 'error' ? [item.name] : [])),
);

/**
 * True when a failed trip may still land: its transaction was sent, and neither a rule of the
 * contract nor the wallet refused it.
 */
export function tripMayLand(state: Pick<TransactionState, 'phase' | 'hash' | 'failure'>): boolean {
  if (state.phase !== 'failed' || state.hash === undefined) return false;
  const code = state.failure?.code;
  return code === undefined || (!CONTRACT_ERRORS.has(code) && code !== 'Rejected');
}

/** How long a trip that may still land is watched, in milliseconds. */
export const UNSURE_TRIP_WATCH_MS = 6 * 60_000;
/** The pause between two looks at it, in milliseconds. */
export const UNSURE_TRIP_POLL_MS = 5_000;

/** What the watch reads. */
export interface UnsureTripIo {
  /** The receipt of the trip's transaction, or undefined while it is not mined. */
  readonly receipt: () => Promise<{ readonly status: 'success' | 'reverted' } | undefined>;
  /** True once the world took the trip from the profile, or the request changed meanwhile. */
  readonly settled: () => boolean;
  readonly sleep: (ms: number) => Promise<void>;
  /** A clock in milliseconds. */
  readonly now: () => number;
}

/**
 * How the watch ended: the world took the trip from the profile (`landed`), its receipt shows it
 * mined (`mined`) or reverted (`reverted`), or nothing showed in time (`gone`: a speed up with
 * another hash may still have been mined; the profile tells, and the world follows it).
 */
export type UnsureTripVerdict = 'landed' | 'mined' | 'reverted' | 'gone';

/** Watches a trip that may still land, until the chain decides or the watch runs out. */
export async function watchUnsureTrip(
  io: UnsureTripIo,
  limitMs: number = UNSURE_TRIP_WATCH_MS,
  pollMs: number = UNSURE_TRIP_POLL_MS,
): Promise<UnsureTripVerdict> {
  const start = io.now();
  for (;;) {
    if (io.settled()) return 'landed';
    const receipt = await io.receipt().catch(() => undefined);
    if (receipt !== undefined) return receipt.status === 'success' ? 'mined' : 'reverted';
    if (io.now() - start >= limitMs) return 'gone';
    await io.sleep(pollMs);
  }
}

/**
 * Keeps the request for a trip to `to` while its transaction may still land, and watches it.
 * Resolves true when the trip landed or was mined (the profile read that follows moves the world
 * without a jump), false when it did not: the caller then drops the request and says why.
 */
export async function holdUnsureTrip(
  to: LocationId,
  receipt: UnsureTripIo['receipt'],
): Promise<boolean> {
  const verdict = await watchUnsureTrip({
    receipt,
    settled: () => useWorldStore.getState().hereRequest !== to,
    sleep: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
    now: () => performance.now(),
  });
  return verdict === 'landed' || verdict === 'mined';
}
