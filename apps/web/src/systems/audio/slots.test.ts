import { LOCATIONS, TOOL_CLASSES, TIER_INDICES } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { SOUND_SLOTS, soundSlotOf } from '../../assets/manifest.ts';
import { engineSlot, jingleSlot, pickVariation, playableFiles, strainSlot } from './slots.ts';
import { soundPlaceOf, soundscapeOf, type SoundscapeInput } from './soundscape.ts';

const VOLUMES = { music: 0.6, sfx: 0.8, ambience: 0.7, voice: 0.9 };

describe('slot selection', () => {
  it('picks among the variations at random without repeating the last one', () => {
    expect(pickVariation(1, 0, () => 0.99)).toBe(0);
    expect(pickVariation(4, undefined, () => 0.99)).toBe(3);
    expect(pickVariation(4, undefined, () => 0)).toBe(0);
    for (const random of [0, 0.3, 0.6, 0.99]) {
      expect(pickVariation(4, 2, () => random)).not.toBe(2);
    }
    expect(pickVariation(2, 0, () => 0)).toBe(1);
    expect(pickVariation(2, 1, () => 0.99)).toBe(0);
  });

  it('reaches every other variation evenly', () => {
    const seen = [0, 0.34, 0.67].map((random) => pickVariation(4, 1, () => random));
    expect(seen).toEqual([0, 2, 3]);
  });

  it('plays nothing of a slot that is not delivered or whose channel is muted', () => {
    const delivered = { ...soundSlotOf('splash'), available: true };
    expect(playableFiles(delivered, VOLUMES)).toHaveLength(4);
    expect(playableFiles({ ...delivered, available: false }, VOLUMES)).toEqual([]);
    expect(playableFiles(delivered, { ...VOLUMES, sfx: 0 })).toEqual([]);
    expect(playableFiles(delivered, { ...VOLUMES, music: 0 })).toHaveLength(4);
  });

  it('names a slot for every vehicle, tier, and strain', () => {
    const ids = new Set(SOUND_SLOTS.map((slot) => slot.id));
    for (const vehicleClass of TOOL_CLASSES) expect(ids.has(engineSlot(vehicleClass))).toBe(true);
    for (const tier of TIER_INDICES) expect(ids.has(jingleSlot(tier))).toBe(true);
    expect(engineSlot(4)).toBe('engine-crane-truck');
    expect(jingleSlot(5)).toBe('jingle-legendary');
    expect(strainSlot('immovable')).toBe('strain-immovable');
    expect(soundSlotOf(engineSlot(2))).toMatchObject({ channel: 'sfx', loop: true });
  });
});

function input(values: Partial<SoundscapeInput> = {}): SoundscapeInput {
  return {
    area: 0,
    destination: undefined,
    panel: undefined,
    conditions: { night: false, rain: false },
    ...values,
  };
}

describe('soundscape', () => {
  it('plays the music and ambience of each place (PRD 16.3)', () => {
    expect(soundscapeOf(input())).toEqual(['music-town', 'ambience-town']);
    expect(soundscapeOf(input({ area: 1 }))).toEqual([
      'music-village-pond',
      'ambience-village-pond',
    ]);
    expect(soundscapeOf(input({ area: 4 }))).toEqual(['music-quarry-lake', 'ambience-quarry-lake']);
    const ids = new Set(SOUND_SLOTS.map((slot) => slot.id));
    for (const location of LOCATIONS) {
      for (const id of soundscapeOf(input({ area: location.id }))) expect(ids.has(id)).toBe(true);
    }
  });

  it('goes inside at the shop, the workshop, and the museum', () => {
    expect(soundPlaceOf(input({ panel: 'merchant' }))).toBe('interior');
    expect(soundscapeOf(input({ panel: 'workshop' }))).toEqual([
      'music-interior',
      'ambience-interior',
    ]);
    expect(soundscapeOf(input({ panel: 'museum' }))).toEqual(['music-museum', 'ambience-museum']);
    // The stall and the board are outdoors, and a lake has no interiors.
    expect(soundPlaceOf(input({ panel: 'stall' }))).toBe('town');
    expect(soundPlaceOf(input({ area: 3, panel: 'merchant' }))).toBe('city-river');
  });

  it('plays the music of the destination on the road, with the engine as the ambience', () => {
    expect(soundscapeOf(input({ area: 'road', destination: 2 }))).toEqual(['music-forest-lake']);
    expect(soundscapeOf(input({ area: 'road', destination: undefined }))).toEqual(['music-town']);
  });

  it('adds crickets at night and rain outdoors, never inside', () => {
    const wet = { night: true, rain: true };
    expect(soundscapeOf(input({ area: 2, conditions: wet }))).toEqual([
      'music-forest-lake',
      'ambience-forest-lake',
      'ambience-night',
      'ambience-rain',
    ]);
    expect(soundscapeOf(input({ area: 'road', destination: 1, conditions: wet }))).toEqual([
      'music-village-pond',
      'ambience-night',
      'ambience-rain',
    ]);
    expect(soundscapeOf(input({ panel: 'museum', conditions: wet }))).toEqual([
      'music-museum',
      'ambience-museum',
    ]);
  });
});
