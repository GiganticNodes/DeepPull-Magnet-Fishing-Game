import { create } from 'zustand';

import type {
  TransactionFailure,
  TransactionPhase,
  TransactionState,
} from '../chain/transaction-machine.ts';

/**
 * The chain actions that are running now, for the transaction status chip of the HUD (PRD 14).
 * Every transaction machine reports its state here. The store holds action names and phases
 * only: nothing confidential, nothing written to disk.
 */

/** How long a finished action stays on the chip, in milliseconds. */
export const FINISHED_VISIBLE_MS = 4_000;

/** One machine and the action it runs. */
export interface Activity {
  /** The machine that reports it. */
  readonly id: string;
  readonly action: string;
  readonly phase: Exclude<TransactionPhase, 'idle'>;
  /** When the action entered this phase, in milliseconds. */
  readonly since: number;
  /** Why a failed action did not go through, in the player's words (`chain/errors.ts`). */
  readonly reason?: string;
}

/** What one machine reports: its phase, its action, and why it failed when it did. */
export type ReportedState = Pick<TransactionState, 'phase' | 'action'> & {
  readonly failure?: TransactionFailure | undefined;
};

/** The travel actions: a trip by road and the tow home. */
const TRIP_ACTIONS: ReadonlySet<string> = new Set(['travel', 'tow']);

/** True while a trip of the player (`travel` or `tow`) has not finished yet. */
export function isTripRunning(activities: readonly Activity[]): boolean {
  return activities.some((activity) => TRIP_ACTIONS.has(activity.action) && !isFinished(activity));
}

function isFinished(activity: Activity): boolean {
  return activity.phase === 'done' || activity.phase === 'failed';
}

function isVisible(activity: Activity, now: number): boolean {
  return !isFinished(activity) || now - activity.since < FINISHED_VISIBLE_MS;
}

/** The activity that entered its phase last, or undefined for none. */
function newest(activities: readonly Activity[]): Activity | undefined {
  let found: Activity | undefined;
  for (const activity of activities) {
    if (found === undefined || activity.since >= found.since) found = activity;
  }
  return found;
}

/**
 * What the chip shows: the newest running action, or when nothing runs, the newest action
 * that finished during the last few seconds.
 */
export function chipActivity(activities: readonly Activity[], now: number): Activity | undefined {
  return (
    newest(activities.filter((activity) => !isFinished(activity))) ??
    newest(activities.filter((activity) => isVisible(activity, now)))
  );
}

/** True while any chain action has not finished yet. */
export function isAnyRunning(activities: readonly Activity[]): boolean {
  return activities.some((activity) => !isFinished(activity));
}

/** The moment the first finished action leaves the chip, or undefined when none is finished. */
export function nextExpiry(activities: readonly Activity[]): number | undefined {
  const finished = activities.filter(isFinished).map((activity) => activity.since);
  return finished.length === 0 ? undefined : Math.min(...finished) + FINISHED_VISIBLE_MS;
}

interface ActivityState {
  readonly activities: readonly Activity[];
  /**
   * Takes the state of one machine. An idle machine leaves the store; finished actions older
   * than `FINISHED_VISIBLE_MS` are dropped.
   */
  readonly report: (id: string, state: ReportedState, now: number) => void;
  /** Drops the finished actions older than `FINISHED_VISIBLE_MS`. */
  readonly prune: (now: number) => void;
  /**
   * Settles the trips whose transaction the chain has already applied (the profile shows the
   * new trip) while their machine still waits for its receipt: the chip says `done` instead of
   * "starting the engine" for minutes. The machine's own later reports of that trip change
   * nothing; its next action starts afresh.
   */
  readonly settleTrips: (now: number) => void;
}

/** Machines whose trip was settled from the profile, until they start another action. */
const settledTrips = new Set<string>();

export const useActivityStore = create<ActivityState>()((set, get) => ({
  activities: [],
  report(id, state, now) {
    if (settledTrips.has(id)) {
      // The trip was settled from the profile: only a new action of the machine counts.
      if (state.phase !== 'preparing' && state.phase !== 'idle') return;
      settledTrips.delete(id);
    }
    const current = get().activities;
    const others = current.filter((activity) => activity.id !== id);
    const previous = current.find((activity) => activity.id === id);
    let next = others;
    if (state.phase !== 'idle') {
      const action = state.action ?? '';
      const reason = state.phase === 'failed' ? state.failure?.message : undefined;
      const unchanged =
        previous?.phase === state.phase && previous.action === action && previous.reason === reason;
      const entry: Activity = unchanged
        ? previous
        : {
            id,
            action,
            phase: state.phase,
            since: now,
            ...(reason === undefined ? {} : { reason }),
          };
      next =
        previous === undefined ? [...others, entry] : current.map((a) => (a.id === id ? entry : a));
    }
    set({ activities: next.filter((activity) => isVisible(activity, now)) });
  },
  prune(now) {
    const current = get().activities;
    const kept = current.filter((activity) => isVisible(activity, now));
    if (kept.length !== current.length) set({ activities: kept });
  },
  settleTrips(now) {
    const current = get().activities;
    const stale = (activity: Activity): boolean =>
      TRIP_ACTIONS.has(activity.action) && activity.phase === 'pending';
    if (!current.some(stale)) return;
    const next = current.map((activity): Activity => {
      if (!stale(activity)) return activity;
      settledTrips.add(activity.id);
      return { id: activity.id, action: activity.action, phase: 'done', since: now };
    });
    set({ activities: next });
  },
}));
