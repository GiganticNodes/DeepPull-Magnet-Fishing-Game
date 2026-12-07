import { TIER_INDICES, type TierIndex } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { soundSlotOf, type SoundSlot, type SoundSlotId } from '../../assets/manifest.ts';
import { DEFAULT_VOLUME } from '../../state/settings-store.ts';
import {
  BUS_TRIM,
  OUTPUT_TRIM_DB,
  SFX_LIMITER,
  categoryGain,
  categoryOf,
  gainToDb,
} from './audio-mix.ts';
import { DEFAULT_MASTER, createAudioEngine } from './engine.ts';
import { FakeContext, settle, type FakeBuffer, type FakeGain } from './fake-audio.ts';
import { channelGain } from './mixing.ts';
import {
  CAST_DUCK,
  SLOT_DUCK,
  SLOT_GAIN_DB,
  SPLASH_HERO,
  catchReaction,
  coinParts,
  coinTicks,
  duckEnd,
  duckEnvelope,
  duckGainAt,
  duckSchedule,
  floorDistanceGain,
  inverseDistanceGain,
  jingleTier,
  pullTension,
  slotGain,
  splashOf,
  stingParts,
  strokeLevel,
  heartbeat,
  type TimedDuck,
} from './reward-mix.ts';
import { SYNTH_PEAK, SYNTH_SOUNDS, SYNTH_VARIANTS, renderSynth } from './reward-synth.ts';
import { jingleSlot } from './slots.ts';

/**
 * The mix of fishing and rewards (bug 157). The levels are checked against the files as the asset
 * pipeline shipped them, measured with FFmpeg's EBU R128 meter (momentary maximum over 400 ms and
 * true peak; bug 157's `progress.md`), through the default settings.
 */

/** The loudest 400 ms of each file (the first take), LUFS, and its true peak, dBTP. */
const FILES: Readonly<Partial<Record<SoundSlotId, { readonly m: number; readonly peak: number }>>> =
  {
    'rope-swing': { m: -23.7, peak: -2.4 },
    'line-whizz': { m: -25.3, peak: -13.8 },
    'splash-small': { m: -26.4, peak: -1.7 },
    'splash-medium': { m: -22.3, peak: -2 },
    'splash-large': { m: -18.3, peak: -3.1 },
    'underwater-thunk': { m: -24.7, peak: -8 },
    'magnet-latch': { m: -23.5, peak: -3.6 },
    'item-surface': { m: -24.1, peak: -12.1 },
    'cargo-drop': { m: -23.7, peak: -8.2 },
    'jingle-junk': { m: -19.8, peak: -8.5 },
    'jingle-common': { m: -17.7, peak: -7.2 },
    'jingle-uncommon': { m: -19.3, peak: -11.5 },
    'jingle-rare': { m: -18.3, peak: -11.1 },
    'jingle-epic': { m: -15.4, peak: -5.1 },
    'jingle-legendary': { m: -14.3, peak: -5.2 },
    'player-cheer': { m: -24.6, peak: -10.2 },
    'player-sigh': { m: -27.1, peak: -19.1 },
    'magnet-empty': { m: -23.6, peak: -10.3 },
    'strain-heavy': { m: -24.1, peak: -8.7 },
    'cable-snap': { m: -26.3, peak: -4.8 },
    'hazard-explosion': { m: -18.5, peak: -3.9 },
    'cargo-full': { m: -29.9, peak: -19.3 },
    sell: { m: -24.7, peak: -11.6 },
    'level-up': { m: -28.3, peak: -11.2 },
    'mission-complete': { m: -17, peak: -5.5 },
    'plaque-fanfare': { m: -15.9, peak: -6 },
  };

/** The integrated loudness of the bed under heavy rain on the Village Pond jetty, and its levels. */
const RAIN_BED: readonly (readonly [number, number])[] = [
  [-30.7, 1], // ambience-rain
  [-30.1, 1], // ambience-village-pond
  [-30.6, 0.5], // rain-on-water, full rain on the shore
  [-30.5, 0.35], // water-lap-shore
  [-29.9, 0.18], // frogs-pond by day in rain
  [-30.4, 0.12], // rain-on-leaves
];

/** The effects bus at the default settings, from the file to the speakers, dB. */
const EFFECTS_DB =
  gainToDb(channelGain(DEFAULT_VOLUME.sfx) * BUS_TRIM.sfx * channelGain(DEFAULT_MASTER)) +
  OUTPUT_TRIM_DB;
const AMBIENCE_DB =
  gainToDb(channelGain(DEFAULT_VOLUME.ambience) * BUS_TRIM.ambience * channelGain(DEFAULT_MASTER)) +
  OUTPUT_TRIM_DB;
const VOICE_LINE_DB =
  -18 +
  gainToDb(channelGain(DEFAULT_VOLUME.voice) * BUS_TRIM.voice * channelGain(DEFAULT_MASTER)) +
  OUTPUT_TRIM_DB;

/** The rain bed at the speakers, LUFS (a power sum of its loops). */
function rainBed(duck = 1): number {
  let power = 0;
  for (const [lufs, level] of RAIN_BED)
    power += 10 ** ((lufs + gainToDb(level) + AMBIENCE_DB) / 10);
  return 10 * Math.log10(power) + gainToDb(duck);
}

/** A slot's loudest moment at the speakers, LUFS, asked at `gain` and `distance` gain. */
function atSpeakers(id: SoundSlotId, gain = 1, distance = 1): number {
  const file = FILES[id];
  if (file === undefined) throw new Error(`No measurement for ${id}.`);
  return (
    file.m + gainToDb(gain * categoryGain(categoryOf(id)) * slotGain(id) * distance) + EFFECTS_DB
  );
}

describe('the levels at the speakers', () => {
  it('lifts the splash, the find, and the reaction well over heavy rain', () => {
    const bed = rainBed();
    // The fishing camera rides 3.6 m behind the stance: a 48 m throw lands about 52 m away.
    for (const tool of [1, 2, 3, 4] as const) {
      const splash = splashOf(tool).id;
      const far = atSpeakers(splash, 1, floorDistanceGain(48 + 3.6, SPLASH_HERO));
      expect(far - bed, splash).toBeGreaterThan(15);
      expect(far, splash).toBeGreaterThan(-33);
    }
    for (const id of ['rope-swing', 'item-surface', 'magnet-latch', 'cargo-drop'] as const) {
      expect(atSpeakers(id) - bed, id).toBeGreaterThan(15);
    }
    const rare = catchReaction(3);
    expect(rare && atSpeakers(rare.id, rare.gain)).toBeGreaterThan(-27);
  });

  it('was buried before: the old splash at 20 m sat under the rain', () => {
    const old = FILES['splash-small'];
    if (old === undefined) throw new Error('No splash measurement.');
    const before = old.m + gainToDb(0.8 * inverseDistanceGain(20 + 3.6, 8)) + EFFECTS_DB;
    expect(before).toBeLessThan(rainBed() + 1);
  });

  it('grows the sting with the tier, up to about a spoken line and never past it', () => {
    let previous = -Infinity;
    for (const tier of TIER_INDICES) {
      const level = atSpeakers(jingleSlot(tier));
      expect(level, `tier ${tier}`).toBeGreaterThan(previous + 1);
      previous = level;
    }
    expect(previous).toBeLessThanOrEqual(VOICE_LINE_DB + 1);
    expect(previous).toBeGreaterThan(VOICE_LINE_DB - 3);
  });

  it('keeps failures clear but under the rewards', () => {
    const reward = atSpeakers('jingle-common');
    for (const id of ['magnet-empty', 'player-sigh', 'cable-snap', 'strain-heavy'] as const) {
      expect(atSpeakers(id) - rainBed(), id).toBeGreaterThan(12);
      expect(atSpeakers(id), id).toBeLessThan(reward + 1);
    }
  });

  it('lets no lifted file hit the effects limiter by more than 5 dB', () => {
    const effects = gainToDb(channelGain(DEFAULT_VOLUME.sfx) * BUS_TRIM.sfx);
    for (const [id, file] of Object.entries(FILES) as [SoundSlotId, { peak: number }][]) {
      const peak = file.peak + gainToDb(categoryGain(categoryOf(id)) * slotGain(id)) + effects;
      expect(peak - SFX_LIMITER.thresholdDb, id).toBeLessThanOrEqual(5);
    }
  });

  it('only lifts slots of the manifest, and never lowers one', () => {
    for (const [id, db] of Object.entries(SLOT_GAIN_DB) as [SoundSlotId, number][]) {
      expect(soundSlotOf(id).id).toBe(id);
      expect(db).toBeGreaterThan(0);
      expect(db).toBeLessThanOrEqual(16);
    }
    expect(slotGain('ui-click')).toBe(1);
  });
});

describe('the hero splash', () => {
  it('keeps its floor however far the magnet lands, where the old rolloff lost 16 dB', () => {
    for (const distance of [9, 20, 30, 48]) {
      const ears = distance + 3.6;
      const hero = floorDistanceGain(ears, SPLASH_HERO);
      expect(hero).toBeGreaterThanOrEqual(SPLASH_HERO.floor);
      expect(hero).toBeLessThanOrEqual(1);
      expect(hero).toBeGreaterThan(inverseDistanceGain(ears, 8));
    }
    expect(floorDistanceGain(5, SPLASH_HERO)).toBe(1);
    expect(floorDistanceGain(500, SPLASH_HERO)).toBeCloseTo(SPLASH_HERO.floor);
    expect(gainToDb(inverseDistanceGain(48 + 3.6, 8))).toBeLessThan(-15);
    expect(gainToDb(floorDistanceGain(48 + 3.6, SPLASH_HERO))).toBeGreaterThan(-3.2);
  });

  it('gets bigger and heavier with the class of the magnet', () => {
    let plunge = 0;
    for (const tool of [1, 2, 3, 4] as const) {
      const splash = splashOf(tool);
      expect(splash.plunge).toBeGreaterThan(plunge);
      plunge = splash.plunge;
    }
    expect(splashOf(1).id).toBe('splash-small');
    expect(splashOf(4).id).toBe('splash-large');
    expect(splashOf(3).rate).toBeLessThan(splashOf(2).rate);
  });
});

describe('bed ducks', () => {
  const duck = (start: number, depth: number, hold = 1): TimedDuck => ({
    start,
    depth,
    attack: 0.2,
    hold,
    release: 1,
  });

  it('dips over the attack, holds, and comes back smoothly over the release', () => {
    const d = duck(1, 0.5);
    expect(duckEnvelope(d, 0.5)).toBe(1);
    expect(duckEnvelope(d, 1.1)).toBeCloseTo(0.75);
    expect(duckEnvelope(d, 1.5)).toBe(0.5);
    expect(duckEnvelope(d, 2.2)).toBeCloseTo(0.5);
    expect(duckEnvelope(d, 2.7)).toBeCloseTo(0.75);
    expect(duckEnvelope(d, duckEnd(d))).toBe(1);
    expect(duckEnvelope(d, 10)).toBe(1);
  });

  it('keeps the deepest duck where two overlap, and ends at full level', () => {
    const ducks = [duck(0, 0.7, 3), duck(1, 0.4, 0.5)];
    expect(duckGainAt(ducks, 0.5)).toBeCloseTo(0.7);
    expect(duckGainAt(ducks, 1.5)).toBeCloseTo(0.4);
    expect(duckGainAt(ducks, 3)).toBeCloseTo(0.7);
    const points = duckSchedule(ducks, 0);
    expect(points.at(-1)).toEqual({ time: 4.2, gain: 1 });
    for (let index = 1; index < points.length; index += 1) {
      expect(points[index]?.time ?? 0).toBeGreaterThan(points[index - 1]?.time ?? 0);
    }
  });

  it('ducks the bed deeper and longer as the sting tier rises', () => {
    let depth = 1;
    let length = 0;
    for (const tier of TIER_INDICES) {
      const sting = SLOT_DUCK[jingleSlot(tier)];
      if (sting === undefined) throw new Error(`No duck for tier ${tier}.`);
      expect(sting.depth).toBeLessThan(depth);
      expect(sting.hold + sting.release).toBeGreaterThanOrEqual(length);
      depth = sting.depth;
      length = sting.hold + sting.release;
    }
    expect(CAST_DUCK.depth).toBeLessThan(1);
  });
});

describe('the engine', () => {
  function setup() {
    const context = new FakeContext();
    const engine = createAudioEngine({
      context: context as unknown as BaseAudioContext,
      destination: context.destination as unknown as AudioNode,
      volumes: { music: 1, sfx: 1, ambience: 1, voice: 1 },
      load: (path) =>
        Promise.resolve({ path, duration: 2 } satisfies FakeBuffer as unknown as AudioBuffer),
      slotOf: (id): SoundSlot => ({ ...soundSlotOf(id), available: true }),
      random: () => 0,
    });
    /** The moment duck of a channel: the node after its speech duck. */
    const bedOf = (index: number): FakeGain => {
      const duck = [...(context.gains[index]?.outputs ?? [])][0] as unknown as FakeGain;
      return [...duck.outputs][0] as unknown as FakeGain;
    };
    return { context, engine, bedOf };
  }

  it('plays a slot at its own lift over its category', async () => {
    const { context, engine } = setup();
    engine.play('splash-small', { gain: 0.5 });
    await settle();
    const [own] = [...(context.sources[0]?.outputs ?? [])] as FakeGain[];
    expect(own?.gain.value).toBeCloseTo(0.5 * slotGain('splash-small'));
    expect(gainToDb(slotGain('splash-small'))).toBeCloseTo(12);
  });

  it('places a hero sound on a linear rolloff that stops at its floor', async () => {
    const { context, engine } = setup();
    engine.play('splash-medium', {
      at: { x: 30, y: 0, z: 0 },
      refDistance: SPLASH_HERO.refDistance,
      maxDistance: SPLASH_HERO.maxDistance,
      floor: SPLASH_HERO.floor,
    });
    engine.play('rope-swing', { at: { x: 2, y: 0, z: 0 }, refDistance: 4 });
    await settle();
    const [hero, plain] = context.panners;
    expect(hero?.distanceModel).toBe('linear');
    expect(hero?.maxDistance).toBe(SPLASH_HERO.maxDistance);
    expect(hero?.rolloffFactor).toBeCloseTo(1 - SPLASH_HERO.floor);
    expect(plain?.distanceModel).toBe('inverse');
    expect(plain?.rolloffFactor).toBe(1);
  });

  it('ducks the music and the ambience under a sting, never the effects or the voices', async () => {
    const { engine, bedOf } = setup();
    engine.play('jingle-legendary');
    await settle();
    const legendary = SLOT_DUCK['jingle-legendary'];
    if (legendary === undefined) throw new Error('The Legendary jingle has no duck.');
    const end = duckEnd({ ...legendary, start: 0 });
    // Channels: music 0, sfx 1, ambience 2, voice 3.
    expect(bedOf(0).gain.target).toBe(1);
    expect(bedOf(0).gain.rampEnd).toBeCloseTo(end);
    expect(bedOf(2).gain.rampEnd).toBeCloseTo(end);
    expect(bedOf(1).gain.rampEnd).toBeUndefined();
    expect(bedOf(3).gain.rampEnd).toBeUndefined();
    expect(engine.debugState().bed).toBe(1);
  });

  it('lets two jingles ring at once, so a sparkle never cuts the tier jingle off', async () => {
    const { context, engine } = setup();
    engine.play('jingle-legendary');
    engine.play('badge-unlocked');
    await settle();
    expect(context.playing()).toHaveLength(2);
  });

  it('plays a synthesized layer only where the context can make buffers', () => {
    const { context, engine } = setup();
    engine.playSynth('coin', { gain: 0.3 });
    expect(context.sources).toHaveLength(0);
  });
});

describe('tier stings and reactions', () => {
  it('lays a sparkle from Uncommon and a deep hit from Epic under the jingle', () => {
    expect(stingParts(0)).toEqual([]);
    expect(stingParts(1)).toEqual([]);
    expect(stingParts(2).map((part) => part.sound)).toEqual(['shimmer']);
    expect(stingParts(5).map((part) => part.sound)).toEqual(['boom', 'shimmer']);
    const shimmer = (tier: TierIndex) =>
      stingParts(tier).find((part) => part.sound === 'shimmer')?.gain ?? 0;
    expect(shimmer(5)).toBeGreaterThan(shimmer(3));
    expect(shimmer(3)).toBeGreaterThan(shimmer(2));
    for (const tier of TIER_INDICES) expect(jingleTier(jingleSlot(tier))).toBe(tier);
    expect(jingleTier('sell')).toBeUndefined();
  });

  it('reacts by the tier: silent for Junk and Common, a small yes, then an excited one', () => {
    expect(catchReaction(0)).toBeUndefined();
    expect(catchReaction(1)).toBeUndefined();
    const small = catchReaction(2);
    const container = catchReaction('container');
    expect(small?.id).toBe('player-cheer');
    expect(container?.gain).toBeLessThan(catchReaction(3)?.gain ?? 0);
    let gain = small?.gain ?? 0;
    let rate = small?.rate ?? 0;
    for (const tier of [3, 4, 5] as const) {
      const reaction = catchReaction(tier);
      expect(reaction?.gain).toBeGreaterThan(gain);
      expect(reaction?.rate).toBeGreaterThanOrEqual(rate);
      gain = reaction?.gain ?? 0;
      rate = reaction?.rate ?? 0;
    }
    expect(gain).toBeLessThanOrEqual(1);
  });
});

describe('coins, tension, strokes, and the heartbeat', () => {
  it('ticks more coins for a bigger value, quickening, and none for nothing', () => {
    expect(coinTicks(0)).toEqual([]);
    expect(coinTicks(-5)).toEqual([]);
    expect(coinTicks(Number.NaN)).toEqual([]);
    expect(coinTicks(3)).toHaveLength(2);
    expect(coinTicks(80).length).toBeGreaterThan(coinTicks(8).length);
    expect(coinTicks(1e9)).toHaveLength(12);
    expect(coinParts(1e9, 16)).toHaveLength(16);
    const ticks = coinTicks(500);
    for (let index = 2; index < ticks.length; index += 1) {
      const gap = (ticks[index]?.delay ?? 0) - (ticks[index - 1]?.delay ?? 0);
      const before = (ticks[index - 1]?.delay ?? 0) - (ticks[index - 2]?.delay ?? 0);
      expect(gap).toBeLessThan(before);
    }
  });

  it('climbs the strain while the pull goes on, then holds', () => {
    const start = pullTension(0);
    const later = pullTension(3);
    const end = pullTension(6);
    expect(later.creak).toBeGreaterThan(start.creak);
    expect(end.creak).toBeGreaterThan(later.creak);
    expect(end.rate).toBeGreaterThan(start.rate);
    expect(pullTension(60)).toEqual(end);
    expect(end.creak).toBeLessThanOrEqual(1);
    // The rig's frame scratch is written in place, not copied.
    const scratch = { creak: 0, rate: 0 };
    expect(pullTension(3, scratch)).toBe(scratch);
    expect(scratch).toEqual(later);
  });

  it('pulses the reel with each pull of the hands', () => {
    expect(strokeLevel(0, 0.5, 1)).toBeCloseTo(0.35);
    expect(strokeLevel(0.25, 0.5, 1)).toBeCloseTo(1);
    expect(strokeLevel(0.5, 0.5, 0.6)).toBeCloseTo(0.21);
  });

  it('beats only once the wait drags on, quicker and louder as it goes', () => {
    expect(heartbeat(1)).toBeUndefined();
    const first = heartbeat(3);
    const later = heartbeat(12);
    expect(first?.period).toBeGreaterThan(later?.period ?? Infinity);
    expect(later?.level).toBeGreaterThan(first?.level ?? 1);
    expect(heartbeat(100)).toEqual(later);
  });
});

describe('synthesized layers', () => {
  it('render every variant under their peak, never silent, the same each time', () => {
    for (const sound of SYNTH_SOUNDS) {
      for (let variant = 0; variant < SYNTH_VARIANTS[sound]; variant += 1) {
        const samples = renderSynth(sound, 48_000, variant);
        let peak = 0;
        for (const sample of samples) {
          expect(Number.isFinite(sample)).toBe(true);
          peak = Math.max(peak, Math.abs(sample));
        }
        expect(peak, `${sound} ${variant}`).toBeCloseTo(SYNTH_PEAK, 5);
        expect(Math.abs(samples[0] ?? 1)).toBe(0);
        expect(renderSynth(sound, 48_000, variant)).toEqual(samples);
      }
    }
  });
});
