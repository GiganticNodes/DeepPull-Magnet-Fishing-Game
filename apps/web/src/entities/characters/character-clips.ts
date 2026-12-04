import type { ScaleClip } from '../../systems/town/counter-scale.ts';

/**
 * Which clip a character model plays (`idle`, `talk`, and the merchant's `weigh`), from the
 * player's place and the conversation only, never from game state (CLAUDE.md section 9). Pure
 * functions; `Characters` plays the answer on the model's `SlotClips`.
 */

/** How long a character talks after the player spoke to it: one loop of its talk clip. */
export const TALK_SECONDS = 4;
/** How long a character greets a player who walks up to it, with its talk clip. */
export const GREET_SECONDS = 2.5;
/** The player is greeted again only after walking farther away than this, in meters. */
export const GREET_RESET_METERS = 14;

export type CharacterClip =
  | { readonly clip: 'idle' }
  | { readonly clip: 'talk' }
  | {
      readonly clip: 'weigh';
      /** Seconds into the weigh clip, the time the counter scale's needle is at. */
      readonly time: number;
    };

/** Whether a character greeted the player of this approach, and until when. */
export interface Greeting {
  /** When the greeting ends, in seconds of the frame clock. */
  readonly until: number;
  /** True from the greeting until the player walked away past `GREET_RESET_METERS`. */
  readonly greeted: boolean;
}

export const NO_GREETING: Greeting = { until: -Infinity, greeted: false };

/**
 * The greeting after this frame: a player who comes within `noticeMeters` is greeted once, for
 * `GREET_SECONDS`, and again only after leaving past `GREET_RESET_METERS`. `distance` is
 * Infinity while the player is not on foot.
 */
export function nextGreeting(
  greeting: Greeting,
  distance: number,
  time: number,
  noticeMeters: number,
): Greeting {
  if (!greeting.greeted && distance < noticeMeters) {
    return { until: time + GREET_SECONDS, greeted: true };
  }
  if (greeting.greeted && distance > GREET_RESET_METERS) return { ...greeting, greeted: false };
  return greeting;
}

export interface ClipInputs {
  /** Seconds since the player spoke to this character, undefined when he is not its partner. */
  readonly talkingFor: number | undefined;
  /** True while the character greets the player. */
  readonly greeting: boolean;
  /** The merchant's weigh at his counter (`scaleClipAt`); `idle` for everyone else. */
  readonly weigh: ScaleClip;
}

/** The clip to play: a weigh in progress first, then a talk, then a greeting, else the idle. */
export function characterClip({ talkingFor, greeting, weigh }: ClipInputs): CharacterClip {
  if (weigh.clip === 'weigh') return weigh;
  if (talkingFor !== undefined && talkingFor >= 0 && talkingFor < TALK_SECONDS) {
    return { clip: 'talk' };
  }
  if (greeting) return { clip: 'talk' };
  return { clip: 'idle' };
}
