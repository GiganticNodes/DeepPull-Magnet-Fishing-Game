import type { TutorialCue, TutorialCueId, TutorialStep } from '@deeppull/game-data';
import { create } from 'zustand';

import { useSubtitleStore, type SubtitleLine } from '../interaction/subtitles.ts';
import { loadProgress, saveProgress, type ProgressStorage } from './progress-storage.ts';
import {
  NO_PROGRESS,
  isDone,
  replayCue,
  skipStep,
  updateTutorial,
  type TutorialFacts,
  type TutorialProgress,
} from './tutorial.ts';

/**
 * The tutorial of the player in this tab: its progress (stored as step numbers), the facts it
 * saw last, and the cues it said during this visit. The facts live in memory only.
 */

/** The subtitle lines of a cue: held until the player dismisses them, each offering a skip. */
export function cueLines(cue: TutorialCue): SubtitleLine[] {
  return cue.lines.map((text) => ({ speaker: cue.speaker, text, step: cue.step, hold: true }));
}

interface TutorialState {
  /** `chainId:game:wallet` of the player the progress belongs to. */
  readonly scope: string | undefined;
  readonly progress: TutorialProgress;
  readonly facts: TutorialFacts | undefined;
  readonly said: ReadonlySet<TutorialCueId>;
  /** Makes `scope` the current player, with its stored progress. */
  readonly enter: (scope: string, storage: ProgressStorage | undefined) => void;
  /** Takes new facts into account: marks steps done and says the cues whose moment came. */
  readonly observe: (facts: TutorialFacts) => void;
  /** Skips a step: its lines leave the screen and it never comes back. */
  readonly skip: (step: TutorialStep) => void;
  /** Says the cue of the open step again, for the angler. Undefined when there is none. */
  readonly replay: () => TutorialCue | undefined;
}

let storageInUse: ProgressStorage | undefined;

function store(scope: string | undefined, progress: TutorialProgress): void {
  if (scope !== undefined) saveProgress(storageInUse, scope, progress);
}

export const useTutorialStore = create<TutorialState>()((set, get) => ({
  scope: undefined,
  progress: NO_PROGRESS,
  facts: undefined,
  said: new Set(),
  enter(scope, storage) {
    if (get().scope === scope && storageInUse === storage) return;
    storageInUse = storage;
    set({ scope, progress: loadProgress(storage, scope), facts: undefined, said: new Set() });
  },
  observe(facts) {
    const { scope, progress, facts: previous, said } = get();
    if (scope === undefined) return;
    const update = updateTutorial(progress, previous, facts, said);
    const nextSaid =
      update.cues.length === 0 ? said : new Set([...said, ...update.cues.map((cue) => cue.id)]);
    if (update.progress !== progress) store(scope, update.progress);
    set({ progress: update.progress, facts, said: nextSaid });
    const subtitles = useSubtitleStore.getState();
    // A step that just happened takes its waiting lines along: the angler does not ask the player
    // to drive down once they stand at the pond. The cues of this turn are said after that, so a
    // result explained at the moment its step completes still shows.
    for (const step of update.progress.done) {
      if (!isDone(progress, step)) subtitles.dropStep(step);
    }
    for (const cue of update.cues) subtitles.say(cueLines(cue));
  },
  skip(step) {
    const { scope, progress } = get();
    const next = skipStep(progress, step);
    if (next !== progress) {
      store(scope, next);
      set({ progress: next });
    }
    useSubtitleStore.getState().dropStep(step);
  },
  replay() {
    const { progress, facts } = get();
    if (!facts?.live) return undefined;
    const cue = replayCue(progress, facts);
    if (cue !== undefined) useSubtitleStore.getState().say(cueLines(cue), 'now');
    return cue;
  },
}));
