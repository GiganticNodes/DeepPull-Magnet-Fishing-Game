import type { TierIndex } from '@deeppull/game-data';

/**
 * The timeline of the container reveal (PRD 8.6 and 14: "the player decrypts it and sees the
 * opening animation with the tier light and jingle"), as a pure function of a few moments: when
 * the reveal started, when the content became known (decrypted, PRD 13.3 `done`), when the
 * opening failed, and the player's presses. The screen asks for the stage at a time and for the
 * time of the next change, so it renders only when the stage changes and CSS does the motion.
 *
 * Until the content is known, the stage depends on the elapsed time alone: the anticipation is
 * the same for every outcome (the plan holds no tier before then), and it loops for as long as
 * the chain takes. Times are milliseconds on one monotonic clock (`performance.now()`).
 */

/**
 * - `enter`: the screen dims and the box drops in.
 * - `idle`, `wobble`, `shake`: the anticipation, identical for every outcome.
 * - `charge`: the content is known; the box shakes hardest before it bursts.
 * - `burst`: the flash and the light of the tier; the box recoils.
 * - `rise`: the content rises out of the box, turns, and settles.
 * - `encore`: Legendary only, the extra beat.
 * - `card`: the card with the name, tier, weight, and value.
 * - `settle`, `failed`: the opening failed; the box settles and the error line shows.
 * - `leave`, `gone`: the screen fades out, then is gone.
 */
export type RevealStage =
  | 'enter'
  | 'idle'
  | 'wobble'
  | 'shake'
  | 'charge'
  | 'burst'
  | 'rise'
  | 'encore'
  | 'card'
  | 'settle'
  | 'failed'
  | 'leave'
  | 'gone';

/** The stages that show nothing of the outcome: before the content is known. */
export const ANTICIPATION_STAGES: ReadonlySet<RevealStage> = new Set([
  'enter',
  'idle',
  'wobble',
  'shake',
]);

/** The stages that show the outcome. */
export const REVEAL_STAGES: ReadonlySet<RevealStage> = new Set(['burst', 'rise', 'encore', 'card']);

/** The Legendary tier: its reveal has an extra beat. */
const LEGENDARY: TierIndex = 5;

/** Durations of the full version, in milliseconds. */
export const REVEAL_TIMING = {
  /** The dim fades in and the box drops in. */
  enter: 450,
  /** The box rests and breathes until it starts to wobble. */
  idleUntil: 1_100,
  /** The first shake. Before it, from `idleUntil`, the box wobbles. */
  firstShake: 1_800,
  /** One shake of the loop, then a wobble of `rest`, again and again. */
  shake: 1_000,
  rest: 600,
  /** The shortest anticipation, so a fast chain still gets its moment of suspense. */
  minAnticipation: 2_300,
  /** The last, hardest shake once the content is known. */
  charge: 600,
  /** The flash and the opening light. */
  burst: 450,
  /** The content rises, turns, and settles. */
  rise: 1_300,
  /** The extra beat of a Legendary content. */
  encore: 900,
  /** Presses on a card younger than this are ignored, so a skip does not close it at once. */
  cardGuard: 250,
  /** The box settles after a failure, before the error line shows. */
  settle: 700,
  /** How long the error line stays before the screen leaves by itself. */
  failedHold: 4_000,
  /** The fade out. */
  leave: 280,
} as const;

/** Durations of the reduced motion version: short fades and no movement. */
export const REDUCED_TIMING = {
  enter: 200,
  failedHold: 4_000,
  leave: 200,
} as const;

/** The highest tension of the anticipation loop; the charge is one above it. */
export const MAX_TENSION = 3;

export interface RevealPlan {
  readonly startedAt: number;
  readonly reduced: boolean;
  /** When the content became known, with its tier. */
  readonly knownAt: number | undefined;
  readonly tier: TierIndex | undefined;
  readonly chargeAt: number | undefined;
  readonly burstAt: number | undefined;
  readonly cardAt: number | undefined;
  readonly failedAt: number | undefined;
  readonly leaveAt: number | undefined;
}

/** The stage at a time, its tension, and the next time the stage can change. */
export interface RevealFrame {
  readonly stage: RevealStage;
  /** 0 at rest to `MAX_TENSION + 1` in the charge: how hard the box shakes and glows. */
  readonly tension: number;
  /** When to ask again; undefined when nothing changes without a press or a new fact. */
  readonly nextAt: number | undefined;
}

/** A reveal that starts now. */
export function startReveal(now: number, reduced: boolean): RevealPlan {
  return {
    startedAt: now,
    reduced,
    knownAt: undefined,
    tier: undefined,
    chargeAt: undefined,
    burstAt: undefined,
    cardAt: undefined,
    failedAt: undefined,
    leaveAt: undefined,
  };
}

/** How long the reveal runs from the burst to the card. */
function revealLength(tier: TierIndex): number {
  return REVEAL_TIMING.burst + REVEAL_TIMING.rise + (tier === LEGENDARY ? REVEAL_TIMING.encore : 0);
}

/**
 * The content is known (decrypted). The anticipation runs at least `minAnticipation`, then the
 * charge, then the burst. Ignored after a failure, a first answer, or a close.
 */
export function markKnown(plan: RevealPlan, now: number, tier: TierIndex): RevealPlan {
  if (plan.knownAt !== undefined || plan.failedAt !== undefined || plan.leaveAt !== undefined) {
    return plan;
  }
  if (plan.reduced) {
    const at = Math.max(now, plan.startedAt + REDUCED_TIMING.enter);
    return { ...plan, knownAt: now, tier, chargeAt: at, burstAt: at, cardAt: at };
  }
  const chargeAt = Math.max(now, plan.startedAt + REVEAL_TIMING.minAnticipation);
  const burstAt = chargeAt + REVEAL_TIMING.charge;
  return { ...plan, knownAt: now, tier, chargeAt, burstAt, cardAt: burstAt + revealLength(tier) };
}

/** The opening failed: the box settles, the error line shows, and the screen leaves later. */
export function markFailed(plan: RevealPlan, now: number): RevealPlan {
  if (plan.knownAt !== undefined || plan.failedAt !== undefined || plan.leaveAt !== undefined) {
    return plan;
  }
  const hold = plan.reduced
    ? REDUCED_TIMING.failedHold
    : REVEAL_TIMING.settle + REVEAL_TIMING.failedHold;
  return { ...plan, failedAt: now, leaveAt: now + hold };
}

/** The anticipation at `elapsed` milliseconds after the start. Pure of the outcome. */
function anticipation(plan: RevealPlan, elapsed: number): RevealFrame {
  const at = plan.startedAt + elapsed;
  if (plan.reduced) {
    return elapsed < REDUCED_TIMING.enter
      ? { stage: 'enter', tension: 0, nextAt: plan.startedAt + REDUCED_TIMING.enter }
      : { stage: 'idle', tension: 0, nextAt: undefined };
  }
  const { enter, idleUntil, firstShake, shake, rest } = REVEAL_TIMING;
  if (elapsed < enter) return { stage: 'enter', tension: 0, nextAt: plan.startedAt + enter };
  if (elapsed < idleUntil) return { stage: 'idle', tension: 0, nextAt: plan.startedAt + idleUntil };
  if (elapsed < firstShake) {
    return { stage: 'wobble', tension: 1, nextAt: plan.startedAt + firstShake };
  }
  const cycle = shake + rest;
  const loop = elapsed - firstShake;
  const round = Math.floor(loop / cycle);
  const within = loop - round * cycle;
  const roundStart = at - within;
  const tension = Math.min(MAX_TENSION, round + 1);
  return within < shake
    ? { stage: 'shake', tension, nextAt: roundStart + shake }
    : { stage: 'wobble', tension, nextAt: roundStart + cycle };
}

/** The earliest of the times after `now`, or the fallback. */
function earliestAfter(now: number, fallback: number | undefined, ...times: number[]) {
  let next = fallback;
  for (const time of times) {
    if (time > now && (next === undefined || time < next)) next = time;
  }
  return next;
}

/** The stage of the reveal at `now`. */
export function revealFrame(plan: RevealPlan, now: number): RevealFrame {
  const leaveFor = plan.reduced ? REDUCED_TIMING.leave : REVEAL_TIMING.leave;
  if (plan.leaveAt !== undefined && now >= plan.leaveAt) {
    const goneAt = plan.leaveAt + leaveFor;
    return now >= goneAt
      ? { stage: 'gone', tension: 0, nextAt: undefined }
      : { stage: 'leave', tension: 0, nextAt: goneAt };
  }
  if (plan.failedAt !== undefined) {
    const settled = plan.failedAt + (plan.reduced ? 0 : REVEAL_TIMING.settle);
    return now < settled
      ? { stage: 'settle', tension: 0, nextAt: settled }
      : { stage: 'failed', tension: 0, nextAt: plan.leaveAt };
  }
  if (plan.cardAt !== undefined && now >= plan.cardAt) {
    return { stage: 'card', tension: 0, nextAt: plan.leaveAt };
  }
  if (plan.burstAt !== undefined && plan.cardAt !== undefined && now >= plan.burstAt) {
    const since = now - plan.burstAt;
    const riseAt = plan.burstAt + REVEAL_TIMING.burst;
    const encoreAt = riseAt + REVEAL_TIMING.rise;
    const stage: RevealStage =
      since < REVEAL_TIMING.burst ? 'burst' : now < encoreAt ? 'rise' : 'encore';
    return { stage, tension: 0, nextAt: earliestAfter(now, plan.cardAt, riseAt, encoreAt) };
  }
  if (plan.chargeAt !== undefined && now >= plan.chargeAt) {
    return { stage: 'charge', tension: MAX_TENSION + 1, nextAt: plan.burstAt };
  }
  const frame = anticipation(plan, Math.max(0, now - plan.startedAt));
  // A known content cuts the loop short at the charge.
  return plan.chargeAt === undefined
    ? frame
    : { ...frame, nextAt: earliestAfter(now, plan.chargeAt, frame.nextAt ?? Infinity) };
}

/** What a press (click, Space, Enter, Escape) did. */
export interface PressResult {
  readonly plan: RevealPlan;
  /** False when the press does nothing now: the content is not known yet. */
  readonly accepted: boolean;
}

/**
 * A press of the player. Before the content is known it does nothing: the chain sets the pace,
 * and the anticipation never ends early. Once known, it skips the rest of the anticipation to the
 * burst; during the reveal it skips to the card; on the card (after a short guard) it closes. On
 * a failure it closes.
 */
export function pressReveal(plan: RevealPlan, now: number): PressResult {
  const { stage } = revealFrame(plan, now);
  const refused = { plan, accepted: false };
  switch (stage) {
    case 'leave':
    case 'gone':
      return refused;
    case 'settle':
    case 'failed':
      return { plan: { ...plan, leaveAt: now }, accepted: true };
    case 'card':
      if (plan.cardAt !== undefined && now - plan.cardAt < REVEAL_TIMING.cardGuard) return refused;
      return { plan: { ...plan, leaveAt: now }, accepted: true };
    case 'burst':
    case 'rise':
    case 'encore':
      return { plan: { ...plan, cardAt: now }, accepted: true };
    case 'enter':
    case 'idle':
    case 'wobble':
    case 'shake':
    case 'charge': {
      if (plan.knownAt === undefined || plan.tier === undefined) return refused;
      if (plan.reduced)
        return { plan: { ...plan, chargeAt: now, burstAt: now, cardAt: now }, accepted: true };
      return {
        plan: { ...plan, chargeAt: now, burstAt: now, cardAt: now + revealLength(plan.tier) },
        accepted: true,
      };
    }
  }
}
