import type { ToolClass } from '@deeppull/game-data';

import type { TransactionPhase } from '../../chain/transaction-machine.ts';
import type { CastView } from '../fishing-flow.ts';
import { toolMotion, type PlayerClip, type ToolMotion } from '../player/player-clips.ts';
import { LIFT_AT_SECONDS } from './rope-hold.ts';
import { flightSeconds, releaseSeconds } from './throw-motion.ts';

export { flightSeconds, releaseSeconds };

/**
 * What the angler, the magnet, and the line show during a cast (PRD 13.3), as a pure timeline of
 * the transaction states. Each visual stage waits for the chain state that allows it, and also
 * lasts a least time, so a fast chain never skips the throw or the sink and a slow one keeps the
 * line working while it waits:
 *
 * | Chain state | Stage |
 * | --- | --- |
 * | preparing | `throw`: the last swing back and the swing forward to the release (`throw-motion.ts`) |
 * | pending | `flight`, `sink`: the magnet flies, splashes, and sinks while the rope pays out |
 * | confirmed | `tighten`: the rope goes taut and the angler starts to pull |
 * | decrypting | `pull`: hand over hand, or the crank, with strain |
 * | done | `surface` and `show` (a catch, a container, junk, an empty magnet, a defused hazard), `stuck` and `giveUp`, or `blast` and `show` |
 * | failed | `slack`: the empty line comes back in |
 *
 * Nothing here learns the result before the decrypted view arrives: until then every cast looks
 * the same. Presentation only; it never reaches the chain.
 */

export type RigStage =
  /** The angler with the magnet in hand, before a throw. */
  | 'ready'
  | 'throw'
  | 'flight'
  | 'sink'
  | 'tighten'
  | 'pull'
  | 'surface'
  | 'show'
  | 'stuck'
  | 'giveUp'
  | 'blast'
  | 'slack';

/** One cast as the rig follows it. Times are milliseconds on one clock. */
export interface CastProgress {
  /** When the throw was released. */
  readonly startedAt: number;
  /** Meters from the stance to the landing point. */
  readonly distance: number;
  readonly tool: ToolClass;
  /** The newest phase of the cast transaction. */
  readonly phase: Exclude<TransactionPhase, 'idle'>;
  /** When each phase was first reached. */
  readonly reached: Partial<Readonly<Record<TransactionPhase, number>>>;
  /** The decrypted result, once there is one. */
  readonly view: CastView | undefined;
}

/**
 * The least time of each stage, in seconds. The throw lasts `releaseSeconds` and the flight
 * `flightSeconds` of the throw's distance (`throw-motion.ts`): a lob leaves the hand sooner and
 * lands sooner than a full swing, and the magnet flies under real gravity.
 */
export const SINK_SECONDS = 1.4;
export const TIGHTEN_SECONDS = 0.9;
export const PULL_SECONDS = 1.6;
/**
 * The magnet comes in under the water to the bank, breaks the surface there, is pulled up the
 * bank or the quay wall hand over hand, and is lifted to the hand (`LIFT_AT_SECONDS` on).
 */
export const SURFACE_SECONDS = 2.6;
export const SHOW_SECONDS = 2.6;
export const GIVE_UP_SECONDS = 2;
export const BLAST_SECONDS = 1;
export const SLACK_SECONDS = 2.2;

/** Seconds a stuck magnet fights before the angler gives up: longer the heavier it is. */
export function stuckSeconds(view: CastView | undefined): number {
  if (view?.kind !== 'stuck') return 2.4;
  switch (view.strain) {
    case 'almost':
      return 2.6;
    case 'heavy':
      return 3;
    case 'immovable':
      return 3.4;
  }
}

/** A stage of the timeline and how long it has run. */
export interface StageNow {
  readonly stage: RigStage | 'rest';
  /** Seconds since the stage began. */
  readonly seconds: number;
  /** Seconds since the throw was released. */
  readonly sinceThrow: number;
}

/** The first time of the phases given, or `Infinity` when none was reached yet. */
function firstOf(progress: CastProgress, phases: readonly TransactionPhase[]): number {
  let first = Infinity;
  for (const phase of phases) {
    const at = progress.reached[phase];
    if (at !== undefined && at < first) first = at;
  }
  return first;
}

/** True for a result that comes up through the surface: a catch, nothing, or a defused hazard. */
function surfaces(view: CastView): boolean {
  return view.kind !== 'stuck' && !(view.kind === 'hazard' && !view.defused);
}

/**
 * The stage of a cast at `now` (milliseconds). `rest` once everything is over: the angler holds
 * the magnet again (`ready`).
 */
export function castStage(progress: CastProgress, now: number): StageNow {
  const ms = 1_000;
  const sinceThrow = Math.max(0, (now - progress.startedAt) / ms);
  const at = (stage: RigStage | 'rest', start: number): StageNow => ({
    stage,
    seconds: Math.max(0, (now - start) / ms),
    sinceThrow,
  });

  const flight = progress.startedAt + releaseSeconds(progress.distance) * ms;
  const sink = flight + flightSeconds(progress.distance) * ms;
  if (now < flight) return at('throw', progress.startedAt);
  if (now < sink) return at('flight', flight);

  if (progress.phase === 'failed') {
    const slack = Math.max(sink, firstOf(progress, ['failed']));
    if (now < slack) return at('sink', sink);
    if (now < slack + SLACK_SECONDS * ms) return at('slack', slack);
    return at('rest', slack + SLACK_SECONDS * ms);
  }

  const tighten = Math.max(
    sink + SINK_SECONDS * ms,
    firstOf(progress, ['confirmed', 'decrypting', 'done']),
  );
  if (now < tighten) return at('sink', sink);
  const pull = Math.max(tighten + TIGHTEN_SECONDS * ms, firstOf(progress, ['decrypting', 'done']));
  if (now < pull) return at('tighten', tighten);
  const view = progress.view;
  const outcome = Math.max(pull + PULL_SECONDS * ms, firstOf(progress, ['done']));
  if (now < outcome || progress.phase !== 'done' || view === undefined) return at('pull', pull);

  if (view.kind === 'stuck') {
    const giveUp = outcome + stuckSeconds(view) * ms;
    if (now < giveUp) return at('stuck', outcome);
    if (now < giveUp + GIVE_UP_SECONDS * ms) return at('giveUp', giveUp);
    return at('rest', giveUp + GIVE_UP_SECONDS * ms);
  }
  const first = surfaces(view) ? SURFACE_SECONDS : BLAST_SECONDS;
  const show = outcome + first * ms;
  if (now < show) return at(surfaces(view) ? 'surface' : 'blast', outcome);
  if (now < show + SHOW_SECONDS * ms) return at('show', show);
  return at('rest', show + SHOW_SECONDS * ms);
}

/** True while the magnet is off the angler's hand: from the throw's release to the end. */
export function magnetAway(stage: RigStage | 'rest'): boolean {
  return stage !== 'ready' && stage !== 'rest' && stage !== 'throw';
}

/** True while the magnet is under the water. */
export function magnetUnderwater(stage: RigStage | 'rest'): boolean {
  return stage === 'sink' || stage === 'tighten' || stage === 'pull' || stage === 'stuck';
}

/** True while the line is taut between the angler and the magnet. */
export function lineTaut(stage: RigStage | 'rest'): boolean {
  return stage === 'tighten' || stage === 'pull' || stage === 'stuck' || stage === 'surface';
}

/** The strain clip of each strain level of a stuck object (the hand line). */
const STRAIN_CLIPS = {
  almost: 'strain_almost',
  heavy: 'strain_heavy',
  immovable: 'strain_immovable',
} as const satisfies Record<string, PlayerClip>;

/** True for a result the angler is glad about: something came up, or a defused hazard. */
export function gladResult(view: CastView | undefined): boolean {
  return view?.kind === 'caught' || (view?.kind === 'hazard' && view.defused);
}

/**
 * The clip of the angler for a stage, the tool, and the result (the clips of the player model).
 *
 * - With the magnet in hand: `fish_ready`, the magnet hanging from the right hand on a short
 *   drop of rope and the coil in the left.
 * - The throw: still `fish_ready`, with the swing of the throw laid over it (`throw-pose.ts`);
 *   the crane magnet is swung out with the levers (`crane`).
 * - Flying and sinking: `fish_payout`, the rope running out through the left hand.
 * - Tightening and pulling: hand over hand (`reel`), or the crank of the winch magnets (`winch`),
 *   or the crane levers (`crane`).
 * - Coming up: hand over hand (or the crank) while the magnet comes in to the bank and up it,
 *   then `fish_lift` from `LIFT_AT_SECONDS`, the last pull that lifts it to the hand.
 * - The result: for a catch or a defused hazard `fish_lift` goes on holding its last frame, the
 *   find held up in front from the fist (no cheer, no jump); `disappointed` otherwise.
 * - Stuck: the strain clip of its level on the hand line (a winch or crane keeps its own work),
 *   then the angler gives up (`disappointed`).
 * - A failed cast: the empty line comes back in like a pull.
 */
export function fishingClip(
  stage: RigStage | 'rest',
  tool: ToolClass,
  view: CastView | undefined,
  seconds = Number.POSITIVE_INFINITY,
): PlayerClip {
  const motion: ToolMotion = toolMotion(tool);
  switch (stage) {
    case 'rest':
    case 'ready':
      return 'fish_ready';
    case 'throw':
      return motion === 'crane' ? 'crane' : 'fish_ready';
    case 'flight':
    case 'sink':
      return motion === 'crane' ? 'crane' : 'fish_payout';
    case 'tighten':
    case 'pull':
    case 'slack':
      return motion === 'hand' ? 'reel' : motion;
    case 'surface':
      if (motion === 'crane') return 'crane';
      if (seconds < LIFT_AT_SECONDS) return motion === 'hand' ? 'reel' : motion;
      return 'fish_lift';
    case 'stuck':
      if (motion !== 'hand') return motion;
      return view?.kind === 'stuck' ? STRAIN_CLIPS[view.strain] : 'strain_heavy';
    case 'giveUp':
    case 'blast':
      return 'disappointed';
    case 'show':
      // The lift of the surface stage plays on (once clips hold their last frame): the find stays
      // up in the fist while the result shows, then the angler takes the ready stance again.
      return gladResult(view) ? 'fish_lift' : 'disappointed';
  }
}
