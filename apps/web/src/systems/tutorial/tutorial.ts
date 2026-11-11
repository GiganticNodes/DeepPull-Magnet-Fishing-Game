import {
  TUTORIAL_STEPS,
  isTutorialStep,
  tutorialCue,
  type TutorialCue,
  type TutorialCueId,
  type TutorialStep,
} from '@deeppull/game-data';

/**
 * The tutorial of PRD 8.19, steps 5 to 10, as a step machine driven by what really happens: the
 * first `travel`, the first Caught, Empty, and Stuck results, the first affordable upgrade, the
 * first sale, the magnet level 2 purchase, and the first museum registration. It never fakes an
 * outcome; it only says the right line when the moment comes. Every step can be skipped.
 *
 * Progress is a set of step numbers: the steps done or skipped. That is all that is ever stored
 * (`progress-storage.ts`). The facts come from the public profile and from the player's own
 * records and balances, which stay in memory.
 */

/** Which results the player's casts have shown so far. */
export interface ResultsSeen {
  readonly caught: boolean;
  readonly empty: boolean;
  readonly stuck: boolean;
}

/** What the tutorial watches. Every field is about the player's own state. */
export interface TutorialFacts {
  /** True while the season runs: before and after it the tutorial says nothing. */
  readonly live: boolean;
  /** True once the first `travel` is mined (step 5). */
  readonly traveled: boolean;
  /** On foot in Town. */
  readonly inTown: boolean;
  /** On foot at a lake. */
  readonly atLake: boolean;
  /** The results among the player's casts; undefined until the records are read. */
  readonly results: ResultsSeen | undefined;
  /** Coins and cargo cover the first upgrade of the progression; undefined until decrypted. */
  readonly firstUpgradeAffordable: boolean | undefined;
  /** At least one sale (step 8). */
  readonly sold: boolean;
  /** The rope magnet is level 2 or more (step 9). */
  readonly upgraded: boolean;
  /** At least one museum registration (step 10). */
  readonly registered: boolean;
  /** A record could be registered at the museum now. */
  readonly hasFind: boolean;
}

/** The steps done or skipped, in order, without repeats. */
export interface TutorialProgress {
  readonly done: readonly TutorialStep[];
}

export const NO_PROGRESS: TutorialProgress = { done: [] };

export function isDone(progress: TutorialProgress, step: TutorialStep): boolean {
  return progress.done.includes(step);
}

/** True once every step is done or skipped. */
export function isFinished(progress: TutorialProgress): boolean {
  return TUTORIAL_STEPS.every((step) => isDone(progress, step));
}

/** Progress from any list of numbers: unknown values and repeats are dropped. */
export function progressOf(steps: readonly unknown[]): TutorialProgress {
  return { done: TUTORIAL_STEPS.filter((step) => steps.some((value) => value === step)) };
}

function withSteps(progress: TutorialProgress, steps: readonly TutorialStep[]): TutorialProgress {
  if (steps.every((step) => isDone(progress, step))) return progress;
  return progressOf([...progress.done, ...steps]);
}

/** True when the facts show that a step has happened. */
export function stepHappened(step: TutorialStep, facts: TutorialFacts): boolean {
  switch (step) {
    case 5:
      return facts.traveled;
    case 6:
      return facts.results?.caught === true && facts.results.empty;
    case 7:
      return facts.results?.stuck === true;
    case 8:
      return facts.sold;
    case 9:
      return facts.upgraded;
    case 10:
      return facts.registered;
  }
}

/** Marks a step as skipped. */
export function skipStep(progress: TutorialProgress, step: TutorialStep): TutorialProgress {
  return isTutorialStep(step) ? withSteps(progress, [step]) : progress;
}

/** The cue each step shows when its moment comes, besides the results of step 6. */
const STEP_CUES: readonly (readonly [TutorialStep, TutorialCueId])[] = [
  [5, 'drive'],
  [6, 'firstCasts'],
  [8, 'sell'],
  [9, 'upgrade'],
  [10, 'museum'],
];

/** True when the moment of a step's cue has come. */
function cueMoment(id: TutorialCueId, progress: TutorialProgress, facts: TutorialFacts): boolean {
  switch (id) {
    case 'drive':
      // The angler calls from the pond while the player stands in Town, not yet set off.
      return facts.inTown && !facts.traveled;
    case 'firstCasts':
      return facts.atLake;
    case 'sell':
      return facts.firstUpgradeAffordable === true && !facts.sold;
    case 'upgrade':
      return facts.inTown && isDone(progress, 8);
    case 'museum':
      return facts.inTown && isDone(progress, 9) && facts.hasFind;
    case 'caught':
    case 'empty':
    case 'strain':
      return false;
  }
}

/** A result that showed up between two looks at the facts, with its cue and step. */
const RESULT_CUES: readonly (readonly [keyof ResultsSeen, TutorialCueId, TutorialStep])[] = [
  ['caught', 'caught', 6],
  ['empty', 'empty', 6],
  ['stuck', 'strain', 7],
];

export interface TutorialUpdate {
  readonly progress: TutorialProgress;
  /** The cues to say now, in order. */
  readonly cues: readonly TutorialCue[];
}

/**
 * One turn of the machine after the facts changed.
 *
 * A result cue is said when the result shows up for the first time while the player watches:
 * after the records were read once (`previous.results` is known), and while its step was still
 * open. Results that were already there at load are not explained again. A step cue is said once
 * per visit when its moment comes, unless its step is done. Then every step the facts show as
 * happened is marked done.
 *
 * @param said The cues said during this visit; their ids are not said again.
 */
export function updateTutorial(
  progress: TutorialProgress,
  previous: TutorialFacts | undefined,
  facts: TutorialFacts,
  said: ReadonlySet<TutorialCueId>,
): TutorialUpdate {
  const cues: TutorialCue[] = [];
  if (facts.live) {
    const before = previous?.results;
    const now = facts.results;
    if (before !== undefined && now !== undefined) {
      for (const [result, id, step] of RESULT_CUES) {
        if (!before[result] && now[result] && !isDone(progress, step) && !said.has(id)) {
          cues.push(tutorialCue(id));
        }
      }
    }
  }
  const happened = TUTORIAL_STEPS.filter((step) => stepHappened(step, facts));
  const next = withSteps(progress, happened);
  if (facts.live) {
    for (const [step, id] of STEP_CUES) {
      if (!isDone(next, step) && !said.has(id) && cueMoment(id, next, facts)) {
        cues.push(tutorialCue(id));
      }
    }
  }
  return { progress: next, cues };
}

/**
 * What the angler repeats when the player asks: the cue of the first open step whose moment it
 * is, or undefined when there is none and the angler gives a tip instead.
 */
export function replayCue(
  progress: TutorialProgress,
  facts: TutorialFacts,
): TutorialCue | undefined {
  for (const [step, id] of STEP_CUES) {
    if (!isDone(progress, step) && cueMoment(id, progress, facts)) return tutorialCue(id);
  }
  return undefined;
}
