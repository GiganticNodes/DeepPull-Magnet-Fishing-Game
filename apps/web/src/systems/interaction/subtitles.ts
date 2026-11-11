import type { CharacterId, TutorialStep } from '@deeppull/game-data';
import { create } from 'zustand';

/**
 * The subtitles of everything the characters say (PRD 5.4, plan Global Constraints): one line at
 * a time, near the bottom of the screen, with the speaker's name. A line the player must read
 * (the tutorial) holds until it is dismissed; small talk also leaves by itself after its reading
 * time. Lines live in memory only.
 */

export interface SubtitleLine {
  readonly speaker: CharacterId;
  readonly text: string;
  /** The tutorial step the line belongs to: the subtitle then offers to skip the step. */
  readonly step?: TutorialStep | undefined;
  /** True when the line stays until the player dismisses it. */
  readonly hold: boolean;
}

export interface Subtitle extends SubtitleLine {
  /** Unique per line said, for React and for the reading timer. */
  readonly key: number;
}

/**
 * How lines join the queue. `now`: the player just did something; the lines replace the small
 * talk waiting and go first, ahead of held lines. `queue`: they wait behind everything else.
 */
export type SayMode = 'now' | 'queue';

/** At most this many lines wait at once: older small talk is dropped first. */
export const MAX_QUEUED_LINES = 12;

/** How long a small talk line stays, in milliseconds: long enough to read it twice. */
export function readingMs(text: string): number {
  return Math.min(7_000, Math.max(2_600, 1_600 + text.length * 60));
}

/** The queue after saying `lines`. Lines already waiting with the same text are not repeated. */
export function enqueue(
  queue: readonly Subtitle[],
  lines: readonly Subtitle[],
  mode: SayMode,
): Subtitle[] {
  if (mode === 'now') {
    const [showing, ...rest] = queue;
    // The line on screen gives way unless the player must read it; then it stays first. Small
    // talk that waits is dropped; held lines wait behind the new ones.
    const front = showing?.hold === true ? [showing] : [];
    const held = rest.filter((line) => line.hold);
    const fresh = lines.filter(
      (line) => ![...front, ...held].some((other) => other.text === line.text),
    );
    return trim([...front, ...fresh, ...held]);
  }
  const fresh = lines.filter((line) => !queue.some((other) => other.text === line.text));
  return trim([...queue, ...fresh]);
}

function trim(queue: Subtitle[]): Subtitle[] {
  while (queue.length > MAX_QUEUED_LINES) {
    const index = queue.findIndex((line, position) => position > 0 && !line.hold);
    queue.splice(index === -1 ? queue.length - 1 : index, 1);
  }
  return queue;
}

/** The queue without the lines of a tutorial step. */
export function withoutStep(queue: readonly Subtitle[], step: TutorialStep): Subtitle[] {
  return queue.filter((line) => line.step !== step);
}

interface SubtitleState {
  /** The line on screen first, then the lines that wait. */
  readonly queue: readonly Subtitle[];
  readonly say: (lines: readonly SubtitleLine[], mode?: SayMode) => void;
  /** Dismisses the line on screen and shows the next one. */
  readonly advance: () => void;
  /** Drops every line of a tutorial step, for example when the player skips it. */
  readonly dropStep: (step: TutorialStep) => void;
  readonly clear: () => void;
}

let nextKey = 1;

export const useSubtitleStore = create<SubtitleState>()((set, get) => ({
  queue: [],
  say(lines, mode = 'queue') {
    if (lines.length === 0) return;
    const keyed = lines.map((line) => ({ ...line, key: nextKey++ }));
    set({ queue: enqueue(get().queue, keyed, mode) });
  },
  advance() {
    if (get().queue.length > 0) set({ queue: get().queue.slice(1) });
  },
  dropStep(step) {
    set({ queue: withoutStep(get().queue, step) });
  },
  clear() {
    set({ queue: [] });
  },
}));

/** The line on screen now, or undefined. */
export function currentSubtitle(): Subtitle | undefined {
  return useSubtitleStore.getState().queue[0];
}
