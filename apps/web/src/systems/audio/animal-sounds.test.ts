import { describe, expect, it } from 'vitest';

import { isSoundSlotId, soundSlotOf, type SoundSlotId } from '../../assets/manifest.ts';
import { SPECIES_TRAITS, type AnimalSpecies } from '../../entities/animals/species.ts';
import {
  CRY_COOLDOWN_SECONDS,
  FLEE_SOUNDS,
  FLUTTER_SOUND,
  HURT_SOUNDS,
  IDLE_SOUNDS,
  WHIMPER_GAIN,
  WHIMPER_SOUNDS,
  cryAllowed,
  hurtCry,
} from './animal-sounds.ts';
import { FALLBACKS, deliveredSlot } from './audio-mix.ts';

const SPECIES = Object.keys(SPECIES_TRAITS) as AnimalSpecies[];

describe('the sounds of hurt animals', () => {
  it('give every species a cry, a whimper, a startle call, and an idle call', () => {
    for (const species of SPECIES) {
      for (const id of [
        HURT_SOUNDS[species],
        WHIMPER_SOUNDS[species],
        FLEE_SOUNDS[species],
        IDLE_SOUNDS[species],
      ]) {
        expect(id, species).toBeDefined();
        expect(isSoundSlotId(id ?? ''), `${species} ${id}`).toBe(true);
      }
    }
    expect(isSoundSlotId(FLUTTER_SOUND)).toBe(true);
  });

  it('give each cry round robin takes and a cooldown, and keep whimpers to a few voices', () => {
    for (const species of SPECIES) {
      const cry = soundSlotOf(HURT_SOUNDS[species]);
      expect(cry.files.length, species).toBeGreaterThanOrEqual(2);
      expect(cry.cooldown, species).toBeGreaterThanOrEqual(1);
      expect(cry.voices, species).toBe(1);
      const whimper = soundSlotOf(WHIMPER_SOUNDS[species]);
      expect(whimper.files.length, species).toBeGreaterThanOrEqual(2);
      expect(whimper.voices, species).toBeLessThanOrEqual(2);
      expect(whimper.loop).toBe(false);
    }
  });

  it('plays something for every whimper today, its own file or an older call', () => {
    const shipped = (id: SoundSlotId): boolean => soundSlotOf(id).available;
    for (const species of SPECIES) {
      const id = WHIMPER_SOUNDS[species];
      const played = deliveredSlot(id, shipped);
      // The ones still to be generated stand in with a call of the same species.
      if (!shipped(id)) {
        expect(FALLBACKS[id], id).toBeDefined();
        expect(played).toBe(FALLBACKS[id]);
      }
    }
  });

  it('cries louder for a harder hit, with a startled yelp for a light one', () => {
    expect(hurtCry('dog', 'light')).toEqual({ id: 'animal-dog-yelp', gain: 0.9 });
    expect(hurtCry('dog', 'medium').id).toBe('animal-dog-hurt');
    expect(hurtCry('dog', 'hard')).toEqual({ id: 'animal-dog-hurt', gain: 1 });
    expect(hurtCry('dog', 'medium').gain).toBeLessThan(hurtCry('dog', 'hard').gain);
    expect(hurtCry('deer', 'light')).toEqual({ id: 'animal-deer-hurt', gain: 0.7 });
    expect(hurtCry('chicken', 'light').id).toBe('animal-chicken-squawk');
    expect(WHIMPER_GAIN).toBeLessThan(hurtCry('dog', 'light').gain);
  });

  it('lets one animal cry once per hit, however often it is hit', () => {
    expect(cryAllowed(Number.NEGATIVE_INFINITY, 0)).toBe(true);
    expect(cryAllowed(10, 10)).toBe(false);
    expect(cryAllowed(10, 10 + CRY_COOLDOWN_SECONDS - 0.01)).toBe(false);
    expect(cryAllowed(10, 10 + CRY_COOLDOWN_SECONDS + 0.01)).toBe(true);
  });
});
