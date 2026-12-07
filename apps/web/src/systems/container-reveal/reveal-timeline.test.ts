import { TIER_INDICES } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  ANTICIPATION_STAGES,
  MAX_TENSION,
  REDUCED_TIMING,
  REVEAL_STAGES,
  REVEAL_TIMING,
  markFailed,
  markKnown,
  pressReveal,
  revealFrame,
  startReveal,
  type RevealPlan,
  type RevealStage,
} from './reveal-timeline.ts';

const T = REVEAL_TIMING;
const START = 1_000;

/** The stage at `ms` after the start. */
function stageAt(plan: RevealPlan, ms: number): RevealStage {
  return revealFrame(plan, START + ms).stage;
}

/** Every stage change from the start up to `until`, by following `nextAt`. */
function stagesOf(plan: RevealPlan, until: number): { stage: RevealStage; at: number }[] {
  const seen: { stage: RevealStage; at: number }[] = [];
  let now = START;
  for (let step = 0; step < 500; step += 1) {
    const frame = revealFrame(plan, now);
    if (seen.at(-1)?.stage !== frame.stage) seen.push({ stage: frame.stage, at: now - START });
    if (frame.nextAt === undefined || frame.nextAt - START > until) break;
    expect(frame.nextAt).toBeGreaterThan(now);
    now = frame.nextAt;
  }
  return seen;
}

describe('container reveal timeline', () => {
  it('runs the anticipation from the elapsed time alone and loops it as long as the chain takes', () => {
    const plan = startReveal(START, false);
    expect(stageAt(plan, 0)).toBe('enter');
    expect(stageAt(plan, T.enter)).toBe('idle');
    expect(stageAt(plan, T.idleUntil)).toBe('wobble');
    expect(stageAt(plan, T.firstShake)).toBe('shake');
    expect(stageAt(plan, T.firstShake + T.shake)).toBe('wobble');
    expect(stageAt(plan, T.firstShake + T.shake + T.rest)).toBe('shake');
    // A slow chain: still shaking a minute later, never revealing anything.
    for (let ms = 0; ms < 60_000; ms += 137) {
      expect(ANTICIPATION_STAGES.has(stageAt(plan, ms))).toBe(true);
    }
    const tensions = [0, 1, 2, 3, 10].map(
      (round) => revealFrame(plan, START + T.firstShake + round * (T.shake + T.rest)).tension,
    );
    expect(tensions).toEqual([1, 2, 3, MAX_TENSION, MAX_TENSION]);
  });

  it('shows nothing of the outcome before the content is known, whatever the tier', () => {
    const knownAt = START + 3_700;
    const unknown = startReveal(START, false);
    for (const tier of TIER_INDICES) {
      const plan = markKnown(startReveal(START, false), knownAt, tier);
      for (let now = START; now < knownAt; now += 50) {
        const { stage, tension } = revealFrame(unknown, now);
        expect(revealFrame(plan, now)).toMatchObject({ stage, tension });
      }
    }
  });

  it('plays the same charge and burst for every tier; only the Legendary reveal is longer', () => {
    const knownAt = START + 3_000;
    const runs = TIER_INDICES.map((tier) =>
      stagesOf(markKnown(startReveal(START, false), knownAt, tier), 20_000),
    );
    const plain = runs[0];
    for (const tier of [1, 2, 3, 4] as const) expect(runs[tier]).toEqual(plain);
    expect(plain?.slice(-4).map((entry) => entry.stage)).toEqual([
      'charge',
      'burst',
      'rise',
      'card',
    ]);
    expect(runs[5]?.slice(-3).map((entry) => entry.stage)).toEqual(['rise', 'encore', 'card']);
    // Every reveal stage comes only after the content is known.
    for (const run of runs) {
      for (const entry of run) {
        if (REVEAL_STAGES.has(entry.stage) || entry.stage === 'charge') {
          expect(entry.at).toBeGreaterThanOrEqual(knownAt - START);
        }
      }
    }
  });

  it('keeps a short anticipation when the chain answers fast', () => {
    const plan = markKnown(startReveal(START, false), START + 100, 2);
    expect(plan.chargeAt).toBe(START + T.minAnticipation);
    expect(plan.burstAt).toBe(START + T.minAnticipation + T.charge);
    expect(plan.cardAt).toBe((plan.burstAt ?? 0) + T.burst + T.rise);
    expect(stageAt(plan, T.minAnticipation - 1)).not.toBe('charge');
    expect(stageAt(plan, T.minAnticipation)).toBe('charge');
    const legendary = markKnown(startReveal(START, false), START + 100, 5);
    expect(legendary.cardAt).toBe((legendary.burstAt ?? 0) + T.burst + T.rise + T.encore);
  });

  it('ignores presses until the content is known, then skips to the burst, the card, and closes', () => {
    let plan = startReveal(START, false);
    for (const ms of [0, 500, 1_500, 2_000, 9_000]) {
      const result = pressReveal(plan, START + ms);
      expect(result.accepted).toBe(false);
      expect(result.plan).toBe(plan);
    }
    plan = markKnown(plan, START + 9_000, 3);
    // Skip the rest of the anticipation: the burst starts at once.
    let result = pressReveal(plan, START + 9_100);
    expect(result.accepted).toBe(true);
    plan = result.plan;
    expect(stageAt(plan, 9_100)).toBe('burst');
    expect(stageAt(plan, 9_100 + T.burst)).toBe('rise');
    // Skip the rise: the card.
    result = pressReveal(plan, START + 9_700);
    plan = result.plan;
    expect(stageAt(plan, 9_700)).toBe('card');
    // A press on a brand new card does nothing, so a double press does not close it.
    expect(pressReveal(plan, START + 9_700 + T.cardGuard - 1).accepted).toBe(false);
    result = pressReveal(plan, START + 9_700 + T.cardGuard);
    expect(result.accepted).toBe(true);
    plan = result.plan;
    expect(stageAt(plan, 9_700 + T.cardGuard)).toBe('leave');
    expect(stageAt(plan, 9_700 + T.cardGuard + T.leave)).toBe('gone');
    expect(pressReveal(plan, START + 20_000).accepted).toBe(false);
  });

  it('skips the charge too once the content is known', () => {
    const plan = markKnown(startReveal(START, false), START + 3_000, 1);
    expect(stageAt(plan, 3_100)).toBe('charge');
    const skipped = pressReveal(plan, START + 3_100).plan;
    expect(stageAt(skipped, 3_100)).toBe('burst');
  });

  it('settles the box on a failure, shows the error, and leaves by itself or on a press', () => {
    const failedAt = START + 4_000;
    const plan = markFailed(startReveal(START, false), failedAt);
    expect(stageAt(plan, 3_999)).toBe('settle');
    expect(stageAt(plan, 4_000)).toBe('settle');
    expect(stageAt(plan, 4_000 + T.settle)).toBe('failed');
    expect(stageAt(plan, 4_000 + T.settle + T.failedHold)).toBe('leave');
    expect(stageAt(plan, 4_000 + T.settle + T.failedHold + T.leave)).toBe('gone');
    // No reveal ever follows a failure.
    expect(markKnown(plan, failedAt + 10, 5)).toBe(plan);
    const closed = pressReveal(plan, failedAt + T.settle + 100);
    expect(closed.accepted).toBe(true);
    expect(stageAt(closed.plan, 4_000 + T.settle + 100)).toBe('leave');
    // A failure after the content is known changes nothing.
    const known = markKnown(startReveal(START, false), START + 3_000, 2);
    expect(markFailed(known, START + 3_500)).toBe(known);
  });

  it('gives the reduced motion version no shake, a fade to the card, and no settle', () => {
    const plan = startReveal(START, true);
    expect(stageAt(plan, 0)).toBe('enter');
    const settled: number = REDUCED_TIMING.enter;
    for (let ms = settled; ms < 30_000; ms += 97) {
      expect(stageAt(plan, ms)).toBe('idle');
      expect(revealFrame(plan, START + ms).tension).toBe(0);
    }
    const fast = markKnown(plan, START + 50, 4);
    expect(stageAt(fast, 199)).toBe('enter');
    expect(stageAt(fast, REDUCED_TIMING.enter)).toBe('card');
    const slow = markKnown(plan, START + 5_000, 4);
    expect(stagesOf(slow, 10_000).map((entry) => entry.stage)).toEqual(['enter', 'idle', 'card']);
    const failed = markFailed(plan, START + 5_000);
    expect(stageAt(failed, 5_000)).toBe('failed');
    expect(stageAt(failed, 5_000 + REDUCED_TIMING.failedHold)).toBe('leave');
  });

  it('always names a later time for the next change while something is due', () => {
    const plans: RevealPlan[] = [
      startReveal(START, false),
      markKnown(startReveal(START, false), START + 4_321, 5),
      markFailed(startReveal(START, false), START + 2_222),
      markKnown(startReveal(START, true), START + 700, 0),
    ];
    for (const plan of plans) {
      for (let now = START; now < START + 12_000; now += 61) {
        const { nextAt, stage } = revealFrame(plan, now);
        if (nextAt === undefined) continue;
        expect(nextAt).toBeGreaterThan(now);
        // Nothing changes before the named time.
        expect(revealFrame(plan, nextAt - 0.5).stage).toBe(stage);
      }
    }
  });
});
