import { DIALOGUE, TIER_INDICES, VOICE_LINES, type CharacterId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  isSoundSlotId,
  soundSlotOf,
  voiceLineFile,
  type SoundSlotId,
} from '../../assets/manifest.ts';
import { SPECIES_TRAITS, type AnimalSpecies } from '../../entities/animals/species.ts';
import { CRASH_FULL_SPEED, CRASH_MIN_SPEED } from '../driving/crash.ts';
import {
  BUMP_SOUNDS,
  FLEE_EXTRAS,
  FLEE_SOUNDS,
  IDLE_SOUNDS,
  IdleCalls,
  knockGain,
} from './animal-sounds.ts';
import { FALLBACKS } from './audio-mix.ts';
import { BodySounds, type BodyInput } from './body-sounds.ts';
import { FISHING_SLOTS } from './fishing-sounds.ts';
import { FOOT_SLOTS } from './footstep-sounds.ts';
import {
  LIGHTEST_IMPACT_GAIN,
  impactGain,
  impactSlot,
  impactSounds,
  scrapeSlot,
} from './impact-sounds.ts';
import { NATURE_BEDS, NATURE_CALLS } from './nature-sounds.ts';
import { jingleSlot } from './slots.ts';
import { TRAFFIC_SLOTS } from './traffic-audio.ts';
import type { ImpactMaterial } from './vehicle-feed.ts';
import { STAND_IN_SLOTS, VEHICLE_SLOTS } from './vehicle-audio.ts';
import {
  ENGINE_LAYERS,
  TIRE_SURFACES,
  engineLayerSlot,
  skidSlot,
  tireRollSlot,
  type EngineKind,
} from './vehicle-sound-model.ts';
import { AFTER_VOICE_MS, barkOf, showsSubtitleText, spokenFileOf, subtitleMs } from './voice.ts';
import { WeatherSounds } from './weather-sounds.ts';

const MATERIALS: readonly ImpactMaterial[] = [
  'metal',
  'post',
  'wood',
  'glass',
  'stone',
  'bush',
  'tree',
  'body',
  'car',
];
const ENGINE_KINDS: readonly EngineKind[] = ['car', 'pickup', 'heavy-truck', 'crane'];

/** The section B ids of the audio v2 brief, each wired to a physical trigger. */
const SECTION_B: readonly SoundSlotId[] = [
  // Vehicle (player).
  'engine-rev-up',
  'engine-decel-pops',
  'transmission-whine',
  'wind-speed',
  'suspension-bump',
  'suspension-land',
  'bottom-out',
  'gravel-spray',
  'mud-squelch',
  'puddle-splash',
  'brake-squeal-low',
  'reverse-beep',
  'headlight-switch',
  'wiper',
  'cargo-rattle',
  'roof-rack-rattle',
  'engine-cooling-tick',
  'seatbelt-and-key',
  // Traffic.
  'traffic-engine-loop',
  'traffic-pass-fast',
  'traffic-brake',
  'traffic-horn-short',
  'traffic-horn-angry',
  'traffic-idle',
  'distant-traffic',
  // Impacts.
  'impact-metal-light',
  'impact-metal-heavy',
  'impact-wood',
  'impact-glass',
  'impact-stone',
  'impact-bush',
  'impact-tree',
  'scrape-loop-metal',
  'scrape-loop-wood',
  'debris-tinkle',
  'hubcap-roll',
  // Player.
  'footstep-run-asphalt',
  'footstep-run-gravel',
  'footstep-run-grass',
  'footstep-run-wood',
  'jump-grunt',
  'land-soft',
  'land-hard',
  'footstep-shallow-water',
  'clothing-rustle',
  'breath-tired',
  // Fishing.
  'line-whizz',
  'splash-small',
  'splash-medium',
  'splash-large',
  'underwater-thunk',
  'cable-creak-strain',
  'drip-loop',
  'item-rattle-in-hand',
  // Nature.
  'crickets-night',
  'frogs-pond',
  'water-lap-shore',
  'jetty-creak',
  'leaves-wind',
  'rain-on-roof',
  'rain-on-water',
  'rain-on-leaves',
  'thunder-distant',
  'thunder-close',
  'river-flow',
  'insects-day',
  'owl-night',
  'rooster-morning',
  'distant-dog',
  // Town life.
  'crowd-murmur',
  'shop-door-bell',
  'market-clatter',
  'lamp-buzz',
  'flag-flap',
  'wind-chime',
];

/**
 * Section B ids with no physical event in the game yet: the ambient cars never stop to open a
 * door, so `traffic-door` stays unwired.
 */
const UNWIRED: ReadonlySet<SoundSlotId> = new Set(['traffic-door']);

const CHARACTERS: readonly CharacterId[] = [
  'merchant',
  'mechanic',
  'fuelAttendant',
  'curator',
  'streetVendor',
  'kid',
  'angler',
];

/** Every id a module wires, so the test below finds each in the manifest. */
function wiredIds(): SoundSlotId[] {
  const ids: SoundSlotId[] = [];
  for (const table of [FLEE_SOUNDS, FLEE_EXTRAS, BUMP_SOUNDS, IDLE_SOUNDS]) {
    ids.push(...Object.values(table));
  }
  for (const kind of ENGINE_KINDS) {
    for (const layer of ENGINE_LAYERS) ids.push(engineLayerSlot(kind, layer));
  }
  for (const surface of TIRE_SURFACES) ids.push(tireRollSlot(surface), skidSlot(surface));
  for (const material of MATERIALS) {
    for (const heavy of [false, true]) {
      const slot = impactSlot(material, heavy);
      if (slot !== undefined) ids.push(slot);
    }
    const scrape = scrapeSlot(material);
    if (scrape !== undefined) ids.push(scrape);
    ids.push(...impactSounds(30, material, true, () => 0).map((sound) => sound.id));
  }
  ids.push(...VEHICLE_SLOTS, ...TRAFFIC_SLOTS, ...FOOT_SLOTS, ...FISHING_SLOTS);
  ids.push(...NATURE_BEDS, ...NATURE_CALLS, 'thunder-distant', 'thunder-close', 'shop-door-bell');
  ids.push('engine-rev-up', 'engine-decel-pops', 'suspension-bump', 'suspension-land');
  ids.push('bottom-out', 'puddle-splash', 'brake-squeal-low', 'headlight-switch');
  ids.push('engine-cooling-tick', 'seatbelt-and-key', 'vehicle-door-open', 'vehicle-door-close');
  for (const character of CHARACTERS) {
    const bark = barkOf(`character:${character}`);
    if (bark !== undefined) ids.push(bark);
  }
  for (const tier of TIER_INDICES) ids.push(jingleSlot(tier));
  return ids;
}

const STILL: BodyInput = {
  dt: 0.1,
  onFoot: true,
  footSpeed: 0,
  water: 'dry',
  splashes: 0,
  climbSeconds: -1,
  driving: false,
  vehicleSpeed: 0,
  vehicleDepth: 0,
  raining: false,
};

describe('sound wiring', () => {
  it('wires only ids of the manifest, each built by the pipeline', () => {
    const ids = wiredIds();
    expect(ids.length).toBeGreaterThan(30);
    for (const id of ids) {
      expect(isSoundSlotId(id), id).toBe(true);
      // A slot not generated yet plays its older stand-in, or one synthesized in the browser.
      const fallback = FALLBACKS[id];
      const playable =
        soundSlotOf(id).available ||
        (fallback !== undefined && soundSlotOf(fallback).available) ||
        STAND_IN_SLOTS.includes(id);
      expect(playable, id).toBe(true);
    }
    // Every new id of the audio v2 brief has its physical trigger, but the one with no event.
    const wired = new Set<SoundSlotId>(ids);
    for (const id of SECTION_B) {
      expect(isSoundSlotId(id), id).toBe(true);
      expect(wired.has(id) || UNWIRED.has(id), id).toBe(true);
    }
    // A fallback stands in for a newer sound with an older one of the manifest.
    for (const [id, fallback] of Object.entries(FALLBACKS)) {
      expect(isSoundSlotId(id), id).toBe(true);
      expect(soundSlotOf(fallback).available, fallback).toBe(true);
    }
    expect(BUMP_SOUNDS.dog).toBe('animal-dog-yelp');
    // Every animal of the world flees with a call.
    for (const species of Object.keys(SPECIES_TRAITS) as AnimalSpecies[]) {
      expect(FLEE_SOUNDS[species], species).toBeDefined();
    }
  });

  it('give every character a bark on the voice channel', () => {
    for (const character of CHARACTERS) {
      const bark = barkOf(`character:${character}`);
      expect(bark).toBeDefined();
      if (bark !== undefined) expect(soundSlotOf(bark).channel).toBe('voice');
    }
    expect(barkOf('door:shop')).toBeUndefined();
    expect(barkOf('character:nobody')).toBeUndefined();
    expect(barkOf(undefined)).toBeUndefined();
  });
});

describe('spoken lines', () => {
  it('map every line of the dialogue data to its recording', () => {
    expect(VOICE_LINES).toHaveLength(70);
    // A line written after the last recording run stays silent until `voice:generate` speaks it.
    const unrecorded = new Set(['vo-mer-idle-5', 'vo-ang-tip-drift']);
    for (const line of VOICE_LINES) {
      expect(spokenFileOf(line.speaker, line.text)).toEqual(
        unrecorded.has(line.id) ? undefined : { lineId: line.id, path: voiceLineFile(line.id) },
      );
    }
    expect(spokenFileOf('merchant', DIALOGUE.merchant.greeting)?.lineId).toBe('vo-mer-greeting');
    // The same text from another speaker, or text that is not a line, stays silent.
    expect(spokenFileOf('kid', DIALOGUE.merchant.greeting)).toBeUndefined();
    expect(spokenFileOf('merchant', 'Not a line of the game.')).toBeUndefined();
  });

  it('hold a spoken subtitle until its recording ends, and hide it only when asked', () => {
    expect(subtitleMs(2_000, undefined)).toBe(2_000);
    expect(subtitleMs(2_000, 3)).toBe(3_000 + AFTER_VOICE_MS);
    expect(subtitleMs(5_000, 1)).toBe(5_000);
    expect(subtitleMs(2_000, Number.NaN)).toBe(2_000);
    expect(showsSubtitleText(false, true, true)).toBe(true);
    expect(showsSubtitleText(false, true, false)).toBe(false);
    // A tutorial line and a line without a recording always show.
    expect(showsSubtitleText(true, true, false)).toBe(true);
    expect(showsSubtitleText(false, false, false)).toBe(true);
  });
});

describe('crash sounds', () => {
  it('scale with the impact speed and pick the sound by material and impulse', () => {
    expect(impactGain(0)).toBe(0);
    expect(impactGain(CRASH_MIN_SPEED)).toBeCloseTo(LIGHTEST_IMPACT_GAIN);
    expect(impactGain(CRASH_FULL_SPEED)).toBeCloseTo(1);
    expect(impactGain(CRASH_FULL_SPEED * 2)).toBe(1);
    expect(impactSounds(0, 'metal', true)).toEqual([]);
    const idsOf = (speed: number, material: ImpactMaterial, metCar = false): string[] =>
      impactSounds(speed, material, metCar, () => 0.9).map((sound) => sound.id);
    // A light knock on a post, a hard hit on one: the body crunches and debris falls.
    expect(idsOf(4, 'metal')).toEqual(['impact-metal-light']);
    expect(idsOf(10, 'metal')).toEqual(['impact-metal-heavy', 'vehicle-impact', 'debris-tinkle']);
    expect(idsOf(4, 'wood')).toEqual(['impact-wood']);
    expect(idsOf(10, 'wood')[0]).toBe('vehicle-hit-fence');
    expect(idsOf(5, 'stone')).toEqual(['impact-stone']);
    expect(idsOf(5, 'tree')).toEqual(['impact-tree']);
    expect(idsOf(5, 'bush')).toEqual(['impact-bush']);
    expect(idsOf(5, 'body')).toEqual(['vehicle-hit-person']);
    // Another car: its crunch over the impact; glass breaks in a fast one.
    expect(idsOf(5, 'car', true)).toEqual(['impact-metal-light', 'vehicle-hit-car']);
    expect(idsOf(14, 'car', true)).toContain('impact-glass');
    expect(idsOf(14, 'car', true)).not.toContain('hubcap-roll');
    expect(impactSounds(14, 'car', true, () => 0).map((sound) => sound.id)).toContain(
      'hubcap-roll',
    );
    // A harder hit is louder.
    const gainOf = (speed: number): number =>
      impactSounds(speed, 'stone', false)[0]?.options.gain ?? 0;
    expect(gainOf(3)).toBeLessThan(gainOf(9));
    expect(scrapeSlot('metal')).toBe('scrape-loop-metal');
    expect(scrapeSlot('tree')).toBe('scrape-loop-wood');
    expect(scrapeSlot('bush')).toBeUndefined();
  });
});

describe('animal sounds', () => {
  it('knock softly at a crawl and space the idle calls of a species', () => {
    expect(knockGain(0)).toBe(0);
    expect(knockGain(1)).toBeLessThan(knockGain(8));
    expect(knockGain(40)).toBe(1);
    const calls = new IdleCalls(() => 0.5);
    expect(calls.due('duck', 0)).toBe(false);
    expect(calls.due('duck', 4)).toBe(false);
    expect(calls.due('duck', 5)).toBe(true);
    expect(calls.due('duck', 6)).toBe(false);
    expect(calls.due('duck', 5 + 9 + 7.5)).toBe(true);
  });
});

describe('body sounds', () => {
  it('splash in, wade deep, stroke, and climb out', () => {
    const body = new BodySounds();
    body.step(STILL);
    expect(body.step({ ...STILL, splashes: 1, water: 'wade', footSpeed: 1 })).toEqual({
      once: ['water-entry'],
      loops: ['water-wade'],
    });
    // Ankle deep the feet splash on each step instead (\`footstep-sounds.ts\`).
    expect(body.step({ ...STILL, splashes: 1, water: 'shallow', footSpeed: 1 }).loops).toEqual([]);
    const strokes: SoundSlotId[] = [];
    for (let frame = 0; frame < 12; frame += 1) {
      strokes.push(...body.step({ ...STILL, splashes: 1, water: 'swim', footSpeed: 1 }).once);
    }
    expect(strokes).toEqual(['swim-stroke']);
    expect(body.step({ ...STILL, splashes: 1, climbSeconds: 0 }).once).toEqual(['water-climb-out']);
  });

  it('sounds a Space stroke at once, and leaves a jump splash to the feet (bug 137)', () => {
    const body = new BodySounds();
    body.step(STILL);
    expect(body.step({ ...STILL, splashes: 1, splashKind: 'stroke', water: 'swim' }).once).toEqual([
      'swim-stroke',
    ]);
    expect(body.step({ ...STILL, splashes: 2, splashKind: 'jump', water: 'wade' }).once).toEqual(
      [],
    );
    expect(body.step({ ...STILL, splashes: 3, splashKind: 'entry', water: 'wade' }).once).toEqual([
      'water-entry',
    ]);
  });

  it('splash into deep water and hear the rain on the roof while driving', () => {
    const body = new BodySounds();
    const drive = { ...STILL, onFoot: false, driving: true, vehicleSpeed: 12 };
    expect(body.step(drive)).toEqual({ once: [], loops: [] });
    expect(body.step({ ...drive, raining: true }).loops).toEqual(['rain-cabin']);
    expect(body.step({ ...drive, vehicleDepth: 0.3 }).once).toEqual(['vehicle-water-splash']);
    expect(body.step({ ...drive, vehicleDepth: 0.4 }).once).toEqual([]);
    body.step(drive);
    expect(body.step({ ...drive, vehicleSpeed: 1, vehicleDepth: 0.3 }).once).toEqual([]);
  });
});

describe('weather', () => {
  it('roll thunder in heavy rain and blow gusts where it is windy, outdoors only', () => {
    const weather = new WeatherSounds(() => 0);
    const heavy = {
      conditions: { night: false, rain: true, heavy: true },
      outdoors: true,
      windy: false,
    };
    expect(weather.step({ ...heavy, now: 0 })).toEqual([]);
    // Random 0: the rare close strike.
    expect(weather.step({ ...heavy, now: 9 })).toEqual(['thunder-close']);
    expect(weather.step({ ...heavy, now: 10 })).toEqual([]);
    expect(weather.step({ ...heavy, now: 27 })).toEqual(['thunder-close']);
    const far = new WeatherSounds(() => 0.9);
    far.step({ ...heavy, now: 0 });
    expect(far.step({ ...heavy, now: 60 })).toEqual(['thunder-distant']);
    expect(weather.step({ ...heavy, outdoors: false, now: 60 })).toEqual([]);
    const windy = { ...heavy, conditions: { night: true, rain: false }, windy: true };
    expect(weather.step({ ...windy, now: 100 })).toEqual([]);
    expect(weather.step({ ...windy, now: 108 })).toEqual(['wind-gust']);
    // Songbirds on a dry day only.
    const day = { ...windy, conditions: { night: false, rain: false }, windy: false };
    expect(weather.step({ ...day, now: 200 })).toEqual([]);
    expect(weather.step({ ...day, now: 205 })).toEqual(['bird-calls']);
    expect(weather.step({ ...day, conditions: { night: true, rain: false }, now: 300 })).toEqual(
      [],
    );
  });
});
