import { voiceLineFor, type CharacterId } from '@deeppull/game-data';
import { create } from 'zustand';

import { voiceLineFile, type SoundSlotId } from '../../assets/manifest.ts';

/**
 * The characters' voices (docs/runbooks/sfx-elevenlabs.md section 3, ADR 0013): the spoken
 * recording of a subtitle line, the bark of a character the player walks up to, and how long a
 * spoken subtitle stays. The client never builds a line id from game state: it matches the
 * speaker and the exact text the subtitle already shows (`voiceLineFor`), so a voice says nothing
 * the screen does not. Nothing here imports the audio engine, so the subtitles may read it.
 */

/** The recording of a subtitle line, or undefined when it has none (it then stays silent). */
export interface SpokenFile {
  readonly lineId: string;
  readonly path: string;
}

export function spokenFileOf(speaker: CharacterId, text: string): SpokenFile | undefined {
  const line = voiceLineFor(speaker, text);
  if (line === undefined) return undefined;
  const path = voiceLineFile(line.id);
  return path === undefined ? undefined : { lineId: line.id, path };
}

/** The bark of each character (non-verbal, `bark-*` rows of the sound inventory). */
const BARKS = {
  merchant: 'bark-merchant',
  mechanic: 'bark-mechanic',
  fuelAttendant: 'bark-fuel-attendant',
  curator: 'bark-curator',
  streetVendor: 'bark-street-vendor',
  kid: 'bark-kid',
  angler: 'bark-angler',
} as const satisfies Record<CharacterId, SoundSlotId>;

/** The bark of an interactable id (`character:merchant`), or undefined for anything else. */
export function barkOf(interactableId: string | undefined): SoundSlotId | undefined {
  if (interactableId?.startsWith('character:') !== true) return undefined;
  const character = interactableId.slice('character:'.length);
  return Object.hasOwn(BARKS, character) ? BARKS[character as CharacterId] : undefined;
}

/** A spoken line stays this long after its recording ends, so the last word can be read. */
export const AFTER_VOICE_MS = 600;

/**
 * How long a small talk subtitle stays: its reading time, or the length of its recording plus
 * a short rest when that is longer.
 */
export function subtitleMs(readMs: number, voiceSeconds: number | undefined): number {
  if (voiceSeconds === undefined || !Number.isFinite(voiceSeconds)) return readMs;
  return Math.max(readMs, Math.round(voiceSeconds * 1_000) + AFTER_VOICE_MS);
}

/**
 * Whether a subtitle shows its text. With subtitles off, only spoken small talk hides: a line
 * without a recording, and a line the player must read and dismiss (the tutorial), always show.
 */
export function showsSubtitleText(hold: boolean, voiced: boolean, subtitlesOn: boolean): boolean {
  return subtitlesOn || hold || !voiced;
}

interface SpokenLineState {
  /** The subtitle key whose recording sounds, and the recording's length in seconds. */
  readonly key: number | undefined;
  readonly seconds: number | undefined;
}

/** The spoken subtitle the audio director started last (memory only). */
export const useSpokenLine = create<SpokenLineState>()(() => ({
  key: undefined,
  seconds: undefined,
}));
