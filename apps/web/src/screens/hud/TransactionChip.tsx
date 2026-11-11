import { useEffect } from 'react';

import {
  chipActivity,
  nextExpiry,
  useActivityStore,
  type Activity,
} from '../../state/activity-store.ts';
import { describeActivity } from './activity-text.ts';

/** A little later than the expiry, so that the prune never runs a moment too early. */
const PRUNE_SLACK_MS = 50;

function chipTone(phase: Activity['phase']): 'running' | 'done' | 'failed' {
  if (phase === 'done' || phase === 'failed') return phase;
  return 'running';
}

/**
 * The transaction status chip of the HUD (PRD 14): the chain action that runs now, in words,
 * and for a few seconds how the last one ended. Nothing shows while nothing runs. The live
 * region stays in the page so that a screen reader hears every change.
 */
export function TransactionChip() {
  const activities = useActivityStore((store) => store.activities);
  const prune = useActivityStore((store) => store.prune);

  useEffect(() => {
    const expiry = nextExpiry(activities);
    if (expiry === undefined) return;
    const timer = setTimeout(
      () => {
        prune(Date.now());
      },
      Math.max(0, expiry - Date.now()) + PRUNE_SLACK_MS,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [activities, prune]);

  const shown = chipActivity(activities, Date.now());
  return (
    <span className="dp-chip-slot" role="status">
      {shown === undefined ? null : <Chip activity={shown} />}
    </span>
  );
}

function Chip({ activity }: { readonly activity: Activity }) {
  const tone = chipTone(activity.phase);
  return (
    <span className={`dp-chip dp-chip--${tone}`}>
      {tone === 'running' ? <span className="dp-chip__ring" aria-hidden="true" /> : null}
      {describeActivity(activity.action, activity.phase)}
    </span>
  );
}
