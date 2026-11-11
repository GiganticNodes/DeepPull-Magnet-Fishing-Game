import type { TierIndex, ToolClass } from '@deeppull/game-data';

import type { SoundSlot, SoundSlotId } from '../../assets/manifest.ts';
import type { Strain } from '../fishing-flow.ts';
import { isAudible, type Volumes } from './mixing.ts';

/**
 * Which file of a sound slot plays (PRD 16.1: variations picked at random), and which slot
 * stands for a vehicle, a tier, or a strain. Pure.
 */

/**
 * A random variation of a slot with `count` files, never the one that played last when there
 * is a choice, so a frequent sound does not repeat itself.
 *
 * @param previous The index that played last, if any.
 * @param random A source of numbers in [0, 1).
 */
export function pickVariation(
  count: number,
  previous: number | undefined,
  random: () => number,
): number {
  if (count <= 1) return 0;
  const avoid = previous !== undefined && previous >= 0 && previous < count;
  const choices = avoid ? count - 1 : count;
  const index = Math.min(choices - 1, Math.max(0, Math.floor(random() * choices)));
  return avoid && index >= previous ? index + 1 : index;
}

/**
 * The files a slot may play now: none while its files are missing (the manifest has not marked
 * it available) or while its channel is muted, so neither case requests or decodes anything.
 */
export function playableFiles(slot: SoundSlot, volumes: Volumes): readonly string[] {
  if (!slot.available || !isAudible(volumes[slot.channel])) return [];
  return slot.files;
}

/** The engine loop of each vehicle class (PRD 16.2). */
const ENGINE_SLOTS = {
  1: 'engine-starter-car',
  2: 'engine-pickup',
  3: 'engine-heavy-truck',
  4: 'engine-crane-truck',
} as const satisfies Record<ToolClass, SoundSlotId>;

export function engineSlot(vehicleClass: ToolClass): SoundSlotId {
  return ENGINE_SLOTS[vehicleClass];
}

/** The jingle of each tier: the same root note, rising grandeur (PRD 16.2). */
const JINGLE_SLOTS = {
  0: 'jingle-junk',
  1: 'jingle-common',
  2: 'jingle-uncommon',
  3: 'jingle-rare',
  4: 'jingle-epic',
  5: 'jingle-legendary',
} as const satisfies Record<TierIndex, SoundSlotId>;

export function jingleSlot(tier: TierIndex): SoundSlotId {
  return JINGLE_SLOTS[tier];
}

/** The strain creak in three intensities (PRD 16.2). */
const STRAIN_SLOTS = {
  almost: 'strain-almost',
  heavy: 'strain-heavy',
  immovable: 'strain-immovable',
} as const satisfies Record<Strain, SoundSlotId>;

export function strainSlot(strain: Strain): SoundSlotId {
  return STRAIN_SLOTS[strain];
}
