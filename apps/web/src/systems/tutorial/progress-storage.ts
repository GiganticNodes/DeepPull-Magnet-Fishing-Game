import { NO_PROGRESS, progressOf, type TutorialProgress } from './tutorial.ts';

/**
 * Where the tutorial keeps its progress: `localStorage`, one key per player (wallet, season
 * instance, and chain), holding the done or skipped step numbers and nothing else. A step number
 * says which lines were already said; it holds no value of the game, decrypted or not. Every
 * read and write is guarded: blocked storage leaves the tutorial running from the start.
 */

/** A change of shape gets a new version, and old values are dropped. */
export const TUTORIAL_STORAGE_PREFIX = 'deeppull:tutorial:v1:';

export type ProgressStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** The key of a player, from `playerScope` (`chainId:game:wallet`, lower case). */
export function tutorialStorageKey(scope: string): string {
  return `${TUTORIAL_STORAGE_PREFIX}${scope}`;
}

/** Progress from stored JSON: a list of step numbers. Anything else is no progress. */
export function parseProgress(raw: unknown): TutorialProgress {
  return Array.isArray(raw) ? progressOf(raw) : NO_PROGRESS;
}

export function loadProgress(
  storage: ProgressStorage | undefined,
  scope: string,
): TutorialProgress {
  if (storage === undefined) return NO_PROGRESS;
  try {
    const stored = storage.getItem(tutorialStorageKey(scope));
    return stored === null ? NO_PROGRESS : parseProgress(JSON.parse(stored));
  } catch {
    return NO_PROGRESS;
  }
}

/** Writes the step numbers. Returns false when the browser refused. */
export function saveProgress(
  storage: ProgressStorage | undefined,
  scope: string,
  progress: TutorialProgress,
): boolean {
  if (storage === undefined) return false;
  try {
    storage.setItem(tutorialStorageKey(scope), JSON.stringify(progress.done));
    return true;
  } catch {
    return false;
  }
}
