import { TREASURE_MAP_CODE, contentByCode } from '@deeppull/game-data';

import type { SoundSlotId } from '../../assets/manifest.ts';
import { lidSlot } from '../audio/cues.ts';
import { jingleSlot } from '../audio/slots.ts';
import type { RevealStage } from './reveal-timeline.ts';

/**
 * The sounds of the container reveal, by the stage it enters. Only shipped sound slots
 * (`docs/runbooks/sfx-elevenlabs.md` section 5): the box rattles on every hard shake (the same
 * for every outcome), the lid or the safe door and the tier's jingle sound with the burst, the
 * map unfolds as a Torn Treasure Map rises, a sparkle marks the Legendary extra beat, and coins
 * are counted as the card shows a coin value. Pure.
 */

export interface RevealCue {
  readonly id: SoundSlotId;
  /** Seconds after the stage begins. */
  readonly delay: number;
  /** Loudness, 0 to 1. */
  readonly gain: number;
}

export interface RevealSoundContext {
  readonly containerCode: number;
  /** Undefined until the content is decrypted. */
  readonly contentCode: number | undefined;
  readonly reduced: boolean;
  /** True once the burst sounds played, so a skip past the burst still plays them once. */
  readonly burstPlayed: boolean;
}

function cue(id: SoundSlotId, delay = 0, gain = 1): RevealCue {
  return { id, delay, gain };
}

/** The lid or door, then the jingle of the content's tier. */
function burstCues(containerCode: number, contentCode: number): RevealCue[] {
  return [
    cue(lidSlot(containerCode), 0, 0.9),
    cue(jingleSlot(contentByCode(contentCode).tier), 0.15),
  ];
}

/** The sounds to play as the reveal enters `stage`. */
export function revealCues(stage: RevealStage, context: RevealSoundContext): readonly RevealCue[] {
  const { containerCode, contentCode, reduced, burstPlayed } = context;
  if (stage === 'shake') return reduced ? [] : [cue('container-rattle', 0, 0.55)];
  // Nothing of the outcome sounds before the content is known.
  if (contentCode === undefined) return [];
  const map = contentCode === TREASURE_MAP_CODE;
  const burst = burstPlayed ? [] : burstCues(containerCode, contentCode);
  switch (stage) {
    case 'burst':
      return burst;
    case 'rise':
      return [...burst, ...(map ? [cue('map-unfold', 0.3)] : [])];
    case 'encore':
      return [...burst, cue('badge-unlocked', 0, 0.8)];
    case 'card':
      // The reduced version has no burst: the lid, the jingle, and the coins come with the card.
      return [...burst, ...(map ? [] : [cue('sell', reduced ? 0.6 : 0.1, 0.45)])];
    default:
      return [];
  }
}

/** True when entering `stage` plays the burst sounds (they play once per reveal). */
export function playsBurst(stage: RevealStage, context: RevealSoundContext): boolean {
  return (
    !context.burstPlayed &&
    context.contentCode !== undefined &&
    (stage === 'burst' || stage === 'rise' || stage === 'encore' || stage === 'card')
  );
}
