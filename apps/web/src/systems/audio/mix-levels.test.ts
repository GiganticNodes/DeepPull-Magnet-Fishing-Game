import { describe, expect, it } from 'vitest';

import { soundSlotOf, type SoundSlot, type SoundSlotId } from '../../assets/manifest.ts';
import { CRASH_FULL_SPEED, CRASH_MIN_SPEED } from '../driving/crash.ts';
import { DEFAULT_VOLUME } from '../../state/settings-store.ts';
import {
  BUS_TRIM,
  DUCK_GAIN,
  MASTER_LIMITER,
  OUTPUT_TRIM_DB,
  SFX_LIMITER,
  VEHICLE_MIX,
  categoryGain,
  categoryOf,
  dbToGain,
  gainToDb,
  limiterMakeupDb,
} from './audio-mix.ts';
import { DEFAULT_MASTER, createAudioEngine } from './engine.ts';
import { FakeContext, settle, type FakeBuffer, type FakeGain } from './fake-audio.ts';
import {
  IMPACT_FLOOR_DB,
  LIGHTEST_IMPACT_GAIN,
  impactGain,
  impactSounds,
} from './impact-sounds.ts';
import { channelGain } from './mixing.ts';
import {
  ENGINE_LAYERS,
  createLayerMix,
  engineLayerMix,
  engineLoudness,
  engineRevs,
  tireRollLevel,
  windLevel,
  type EngineKind,
} from './vehicle-sound-model.ts';

/**
 * The levels of the mix (agent 107): the player's engine clearly over its tires and the wind,
 * louder under load and high revs, crashes from a clearly audible knock to a loud hit within the
 * limiters, and spoken lines always on top.
 */

/** The integrated loudness the asset pipeline gives each category's files (`audio:build`). */
const FILE_LUFS = { engine: -24, tireWind: -26, impact: -20, voice: -18 } as const;
/** The worst true peak of an impact file (`impact` peaks at or below -3 dBTP). */
const IMPACT_FILE_PEAK_DB = -3;

/** The power sum of the engine layers (they crossfade with equal power), as a gain. */
function engineGainAt(kind: EngineKind, revs: number, throttle: number): number {
  const mix = engineLayerMix(kind, revs, throttle, createLayerMix());
  let power = 0;
  for (const layer of ENGINE_LAYERS) power += mix.level[layer] ** 2;
  return Math.sqrt(power) * dbToGain(VEHICLE_MIX.engineGainDb);
}

describe('engine loudness', () => {
  it('rises with the throttle and with the revs', () => {
    for (const kind of ['car', 'pickup', 'heavy-truck', 'crane'] as const) {
      let previous = 0;
      for (const revs of [0.25, 0.4, 0.55, 0.7, 0.85, 1]) {
        const off = engineLoudness(kind, revs, 0);
        const half = engineLoudness(kind, revs, 0.5);
        const full = engineLoudness(kind, revs, 1);
        expect(half).toBeGreaterThan(off);
        expect(full).toBeGreaterThan(half);
        expect(full).toBeGreaterThan(previous);
        previous = full;
      }
      expect(engineLoudness(kind, 1, 1)).toBeCloseTo(1);
      expect(engineLoudness(kind, 0, 1)).toBe(0);
    }
  });

  it('is louder at full throttle and high revs than at a cruise, and quieter at idle', () => {
    const kind = 'car';
    const idle = engineGainAt(
      kind,
      engineRevs(kind, { revs: 0, throttle: 0, speed: 0, running: true }),
      0,
    );
    const cruise = engineGainAt(kind, 0.5, 0.35);
    const full = engineGainAt(kind, 0.9, 1);
    expect(gainToDb(full) - gainToDb(cruise)).toBeGreaterThan(3);
    expect(gainToDb(cruise)).toBeGreaterThan(gainToDb(idle));
  });

  it('stays clearly over the tires and the wind at a cruise', () => {
    for (const speed of [8, 12, 16, 20, 25]) {
      for (const throttle of [0.35, 0.6, 1]) {
        const engine = FILE_LUFS.engine + gainToDb(engineGainAt('car', 0.5, throttle));
        const road = FILE_LUFS.tireWind + gainToDb(tireRollLevel(speed, 'asphalt', 1));
        // Gravel, the loudest surface, with every wheel on it.
        const gravel = FILE_LUFS.tireWind + gainToDb(tireRollLevel(speed, 'gravel', 1));
        const wind = FILE_LUFS.tireWind + gainToDb(windLevel(speed));
        expect(engine - road).toBeGreaterThan(6);
        expect(engine - gravel).toBeGreaterThan(3);
        expect(engine - wind).toBeGreaterThan(6);
      }
    }
  });

  it('never drowns out a spoken line, even at full throttle', () => {
    const effects = BUS_TRIM.sfx * channelGain(DEFAULT_VOLUME.sfx);
    const engine = FILE_LUFS.engine + gainToDb(engineGainAt('car', 1, 1) * effects * DUCK_GAIN.sfx);
    const voice = FILE_LUFS.voice + gainToDb(BUS_TRIM.voice * channelGain(DEFAULT_VOLUME.voice));
    expect(voice - engine).toBeGreaterThan(12);
  });
});

describe('impact loudness', () => {
  it('starts at a clearly audible floor and rises in decibels with the impulse', () => {
    expect(impactGain(0)).toBe(0);
    expect(impactGain(CRASH_MIN_SPEED)).toBeCloseTo(LIGHTEST_IMPACT_GAIN);
    expect(gainToDb(LIGHTEST_IMPACT_GAIN)).toBeCloseTo(IMPACT_FLOOR_DB);
    expect(IMPACT_FLOOR_DB).toBeGreaterThanOrEqual(-12);
    expect(impactGain(CRASH_FULL_SPEED)).toBeCloseTo(1);
    let previous = 0;
    for (let speed = CRASH_MIN_SPEED; speed <= CRASH_FULL_SPEED + 4; speed += 0.25) {
      const gain = impactGain(speed);
      expect(gain).toBeGreaterThanOrEqual(previous);
      expect(gain).toBeLessThanOrEqual(1);
      previous = gain;
    }
    // Perceptual: a medium hit is already well up, not a linear crawl from the floor.
    expect(gainToDb(impactGain(7))).toBeGreaterThan(IMPACT_FLOOR_DB / 2);
  });

  it('lifts crashes over their bus, and nothing else', () => {
    expect(gainToDb(categoryGain('impact'))).toBeGreaterThanOrEqual(6);
    for (const category of ['voice', 'ui', 'player', 'nature', 'town', 'fishing'] as const) {
      expect(categoryGain(category)).toBe(1);
    }
    // The fishing hazard's explosion is no crash of the vehicle: it keeps its level.
    expect(categoryOf('hazard-explosion')).toBe('fishing');
  });

  it('keeps one hard hit under the effects limiter, and the limiter under the master one', () => {
    const effects = BUS_TRIM.sfx * channelGain(DEFAULT_VOLUME.sfx);
    const loudest = Math.max(
      ...impactSounds(CRASH_FULL_SPEED, 'car', true, () => 0).map(
        (sound) => sound.options.gain ?? 1,
      ),
    );
    const peak = IMPACT_FILE_PEAK_DB + gainToDb(loudest * categoryGain('impact') * effects);
    expect(peak).toBeLessThanOrEqual(SFX_LIMITER.thresholdDb);
    // The effects limiter's ceiling after the master slider stays under the master limiter.
    const ceiling = SFX_LIMITER.thresholdDb + gainToDb(channelGain(1)) + OUTPUT_TRIM_DB;
    expect(ceiling).toBeLessThan(MASTER_LIMITER.thresholdDb);
    expect(gainToDb(channelGain(DEFAULT_MASTER))).toBeLessThan(0);
  });

  it('takes back the make-up gain the browser adds to a hard-knee limiter', () => {
    // Web Audio: make-up = (1 / curve(1))^0.6; a hard knee at T dB with ratio R maps 0 dB to T(1 - 1/R).
    expect(limiterMakeupDb({ thresholdDb: -6, ratio: 12, attack: 0, release: 0 })).toBeCloseTo(
      0.6 * 6 * (11 / 12),
    );
    expect(limiterMakeupDb({ thresholdDb: 0, ratio: 20, attack: 0, release: 0 })).toBeCloseTo(0);
  });
});

describe('the engine graph', () => {
  function delivered(id: SoundSlotId): SoundSlot {
    return { ...soundSlotOf(id), available: true };
  }

  it('plays a crash with its category gain on the effects channel, and ducks it under a line', async () => {
    const context = new FakeContext();
    const engine = createAudioEngine({
      context: context as unknown as BaseAudioContext,
      destination: context.destination as unknown as AudioNode,
      volumes: { music: 1, sfx: 1, ambience: 1, voice: 1 },
      load: (path) =>
        Promise.resolve({ path, duration: 2 } satisfies FakeBuffer as unknown as AudioBuffer),
      slotOf: delivered,
      random: () => 0,
    });
    engine.play('impact-stone', { gain: 0.5 });
    await settle();
    const [source] = context.sources;
    const [own] = [...(source?.outputs ?? [])] as FakeGain[];
    expect(own?.gain.value).toBeCloseTo(0.5 * categoryGain('impact'));
    expect(engine.debugState().played.at(-1)?.gain).toBeCloseTo(0.5 * categoryGain('impact'));
    expect(engine.debugState().outputTrim).toBeCloseTo(dbToGain(OUTPUT_TRIM_DB));
    await engine.speak('/assets/audio/voice/vo-kid-claim.mp3', 'vo-kid-claim');
    const duck = [...(context.gains[1]?.outputs ?? [])][0] as unknown as FakeGain;
    expect(duck.gain.target).toBeCloseTo(DUCK_GAIN.sfx);
    expect(engine.debugState().buses.sfx).toBeCloseTo(BUS_TRIM.sfx * DUCK_GAIN.sfx);
    engine.hush();
    expect(duck.gain.target).toBe(1);
  });
});
