import {
  CONTAINER_CONTENTS,
  CONTAINERS,
  DIRECT_ITEMS,
  HAZARDS,
  LAKEBED_ENTRIES,
  VOICE_LINES,
} from '@deeppull/game-data';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import generated from './available-models.generated.json' with { type: 'json' };
import availableAudio from './available-sounds.generated.json' with { type: 'json' };
import {
  BRIDGE_CREEK,
  HAS_VOICE_LINES,
  LOCATION_SLUGS,
  MODEL_SLOTS,
  SOUND_SLOTS,
  assetUrl,
  catalogModelId,
  isSoundSlotId,
  lakeLocation,
  locationAvailable,
  locationPath,
  modelSlotOf,
  soundFiles,
  soundSlotOf,
  voiceLineFile,
} from './manifest.ts';

/** The folder the site serves `/assets/...` from. */
const PUBLIC = path.resolve(import.meta.dirname, '..', '..', 'public');

describe('model slots', () => {
  it('have unique ids and GLB paths under /assets/models/', () => {
    const ids = MODEL_SLOTS.map((slot) => slot.id);
    expect(new Set(ids).size).toBe(ids.length);
    const paths = MODEL_SLOTS.map((slot) => slot.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const slot of MODEL_SLOTS) {
      expect(slot.path).toBe(`/assets/models/${slot.group}/${slot.id}.glb`);
      expect(slot.path).toMatch(/^\/assets\/models\/[a-z]+\/[a-z0-9-]+\.glb$/);
    }
  });

  it('cover every item, container, hazard, and content of the catalog', () => {
    for (const entry of [...LAKEBED_ENTRIES, ...CONTAINER_CONTENTS]) {
      expect(modelSlotOf(catalogModelId(entry.code)).id).toBe(catalogModelId(entry.code));
    }
    const count = (group: string) => MODEL_SLOTS.filter((slot) => slot.group === group).length;
    expect(count('items')).toBe(DIRECT_ITEMS.length);
    expect(count('containers')).toBe(CONTAINERS.length);
    expect(count('hazards')).toBe(HAZARDS.length);
    expect(count('contents')).toBe(CONTAINER_CONTENTS.length);
    expect(catalogModelId(7)).toBe('item-007');
    expect(catalogModelId(49)).toBe('container-049');
    expect(catalogModelId(58)).toBe('hazard-058');
    expect(catalogModelId(116)).toBe('content-116');
  });

  it('list the vehicles, the characters, the magnets, and the wearables', () => {
    expect(modelSlotOf('starter-car').group).toBe('vehicles');
    expect(modelSlotOf('tow-truck').group).toBe('vehicles');
    expect(modelSlotOf('angler').group).toBe('characters');
    expect(MODEL_SLOTS.filter((slot) => slot.id.startsWith('magnet-class-'))).toHaveLength(12);
    expect(MODEL_SLOTS.filter((slot) => slot.group === 'cosmetics')).toHaveLength(6);
  });

  it('are available exactly when the asset pipeline wrote their file', () => {
    const written = new Set(generated.models);
    for (const slot of MODEL_SLOTS) {
      expect(slot.available, slot.id).toBe(written.has(slot.id));
      if (slot.available) expect(existsSync(path.join(PUBLIC, slot.path)), slot.path).toBe(true);
    }
    // Every slot the pipeline names is a slot of this manifest.
    for (const id of written)
      expect(
        MODEL_SLOTS.some((slot) => slot.id === id),
        id,
      ).toBe(true);
    expect(() => modelSlotOf('item-999')).toThrow(RangeError);
  });
});

describe('locations', () => {
  it('name the four lakes in lake order and the bridge creek', () => {
    expect([lakeLocation(1), lakeLocation(2), lakeLocation(3), lakeLocation(4)]).toEqual([
      'village-pond',
      'forest-lake',
      'city-river',
      'quarry-lake',
    ]);
    expect(LOCATION_SLUGS).toContain(BRIDGE_CREEK);
  });

  it('are available exactly when the pipeline wrote their layout and ground', () => {
    for (const slug of LOCATION_SLUGS) {
      expect(locationAvailable(slug), slug).toBe(generated.locations.includes(slug));
      expect(locationPath(slug)).toBe(`/assets/locations/${slug}.json`);
      if (!locationAvailable(slug)) continue;
      expect(existsSync(path.join(PUBLIC, locationPath(slug))), slug).toBe(true);
      expect(existsSync(path.join(PUBLIC, 'assets', 'models', 'locations', `${slug}.glb`))).toBe(
        true,
      );
    }
  });
});

describe('sound slots', () => {
  it('have unique ids and MP3 files under the folder of their channel', () => {
    const ids = SOUND_SLOTS.map((slot) => slot.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const slot of SOUND_SLOTS) {
      expect(slot.files.length).toBeGreaterThan(0);
      for (const file of slot.files) {
        expect(file.startsWith(`/assets/audio/${slot.channel}/${slot.id}`)).toBe(true);
        expect(file.endsWith('.mp3')).toBe(true);
      }
    }
  });

  it('give frequent sounds variations and every area its ambience and music', () => {
    expect(soundSlotOf('splash').files).toEqual([
      '/assets/audio/sfx/splash-1.mp3',
      '/assets/audio/sfx/splash-2.mp3',
      '/assets/audio/sfx/splash-3.mp3',
      '/assets/audio/sfx/splash-4.mp3',
    ]);
    for (const area of ['town', 'village-pond', 'forest-lake', 'city-river', 'quarry-lake']) {
      expect(SOUND_SLOTS.some((slot) => slot.id === `ambience-${area}`)).toBe(true);
      expect(SOUND_SLOTS.some((slot) => slot.id === `music-${area}`)).toBe(true);
    }
    expect(soundSlotOf('music-town')).toMatchObject({ channel: 'music', loop: true });
    expect(soundSlotOf('cable-snap')).toMatchObject({ channel: 'sfx', loop: false });
  });

  it('play only the slots the pipeline built, and stay silent for the rest', () => {
    const built = new Set(availableAudio.sounds);
    for (const slot of SOUND_SLOTS) {
      expect(slot.available).toBe(built.has(slot.id));
      expect(soundFiles(slot.id)).toEqual(slot.available ? slot.files : []);
      expect(slot.voices).toBeGreaterThan(0);
      expect(slot.cooldown).toBeGreaterThanOrEqual(0);
    }
    // No music is generated (CC0 sources only): the music slots stay silent.
    expect(soundSlotOf('music-town').available).toBe(false);
    for (const id of built) expect(isSoundSlotId(id)).toBe(true);
  });

  it('serve a spoken line only when the pipeline built it', () => {
    const built = new Set(availableAudio.voice);
    for (const line of VOICE_LINES) {
      expect(voiceLineFile(line.id)).toBe(
        built.has(line.id) ? `/assets/audio/voice/${line.id}.mp3` : undefined,
      );
    }
    expect(voiceLineFile('vo-not-a-line')).toBeUndefined();
    expect(HAS_VOICE_LINES).toBe(built.size > 0);
  });
});

describe('assetUrl', () => {
  it('serves assets below the base of the site', () => {
    expect(assetUrl('/assets/models/vehicles/pickup.glb')).toBe(
      `${import.meta.env.BASE_URL}assets/models/vehicles/pickup.glb`,
    );
  });
});
