import { describe, expect, it, vi } from 'vitest';

import { soundSlotOf, type SoundSlot, type SoundSlotId } from '../../assets/manifest.ts';
import {
  CUE_FADE_SECONDS,
  MAX_ONE_SHOTS,
  SCENE_FADE_SECONDS,
  STALE_ONE_SHOT_SECONDS,
  createAudioEngine,
} from './engine.ts';
import { BUS_TRIM, categoryGain } from './audio-mix.ts';
import { FakeContext, settle, type FakeBuffer, type FakeGain } from './fake-audio.ts';
import { channelGain, isAudible, type Volumes } from './mixing.ts';

const VOLUMES: Volumes = { music: 0.5, sfx: 1, ambience: 0.8, voice: 0.9 };

/** Every slot of the manifest, as if the asset pipeline had delivered all of them. */
function delivered(id: SoundSlotId): SoundSlot {
  return { ...soundSlotOf(id), available: true };
}

function setup(options: { volumes?: Volumes; slotOf?: (id: SoundSlotId) => SoundSlot } = {}) {
  const context = new FakeContext();
  const load = vi.fn((path: string) =>
    Promise.resolve({ path, duration: 10 } satisfies FakeBuffer as unknown as AudioBuffer),
  );
  const engine = createAudioEngine({
    context: context as unknown as BaseAudioContext,
    destination: context.destination as unknown as AudioNode,
    volumes: options.volumes ?? VOLUMES,
    load,
    slotOf: options.slotOf ?? delivered,
    random: () => 0,
  });
  /** The channel gain a source ends in, through its own gain if it has one. */
  const channelOf = (node: { outputs: Set<unknown> }): FakeGain | undefined => {
    const [next] = [...node.outputs] as FakeGain[];
    if (next === undefined) return undefined;
    return context.gains.indexOf(next) < 4 ? next : channelOf(next);
  };
  const [music, sfx, ambience, voice] = context.gains;
  return { context, engine, load, channelOf, channels: { music, sfx, ambience, voice } };
}

describe('channel mixing', () => {
  it('turns slider values into gains: squared, clamped, and zero for muted', () => {
    expect(channelGain(1)).toBe(1);
    expect(channelGain(0.5)).toBe(0.25);
    expect(channelGain(0)).toBe(0);
    expect(channelGain(2)).toBe(1);
    expect(channelGain(-1)).toBe(0);
    expect(channelGain(Number.NaN)).toBe(0);
    expect(isAudible(0)).toBe(false);
    expect(isAudible(0.05)).toBe(true);
  });

  it('feeds four trimmed channel gains from the volumes into the listener', () => {
    const { context, engine, channels } = setup();
    // The slider squared, under the channel's fixed trim: effects and ambience sit under voices.
    expect(channels.music?.gain.value).toBeCloseTo(0.25 * BUS_TRIM.music);
    expect(channels.sfx?.gain.value).toBeCloseTo(BUS_TRIM.sfx);
    expect(channels.ambience?.gain.value).toBeCloseTo(0.64 * BUS_TRIM.ambience);
    expect(BUS_TRIM.sfx).toBeLessThan(BUS_TRIM.voice);
    expect(BUS_TRIM.ambience).toBeLessThan(BUS_TRIM.sfx);
    /** True when a node leads to the listener through the duck, filter, master, and limiter. */
    const reaches = (node: { outputs: Set<unknown> }): boolean =>
      node.outputs.has(context.destination) ||
      [...node.outputs].some((next) => reaches(next as { outputs: Set<unknown> }));
    for (const channel of Object.values(channels)) {
      expect(channel !== undefined && reaches(channel)).toBe(true);
    }
    engine.setVolumes({ music: 1, sfx: 0.5, ambience: 0, voice: 1 });
    expect(channels.music?.gain.target).toBeCloseTo(BUS_TRIM.music);
    expect(channels.sfx?.gain.target).toBeCloseTo(0.25 * BUS_TRIM.sfx);
    expect(channels.ambience?.gain.target).toBe(0);
    expect(channels.voice?.gain.target).toBe(1);
    engine.setVolumes({ music: 1, sfx: 0.5, ambience: 0, voice: 0.5 });
    expect(channels.voice?.gain.target).toBe(0.25);
  });

  it('disconnects every channel when disposed', () => {
    const { engine, channels } = setup();
    engine.dispose();
    for (const channel of Object.values(channels)) expect(channel?.outputs.size).toBe(0);
  });
});

describe('one shots', () => {
  it('play on the channel of their slot and load each file once', async () => {
    const { context, engine, load, channelOf, channels } = setup();
    engine.play('cable-snap');
    engine.play('cable-snap', { delay: 0.5 });
    await settle();
    expect(load).toHaveBeenCalledExactlyOnceWith('/assets/audio/sfx/cable-snap.mp3');
    expect(context.sources).toHaveLength(2);
    const [first, second] = context.sources;
    expect(first && channelOf(first)).toBe(channels.sfx);
    expect(first?.startedAt).toBe(0);
    expect(second?.startedAt).toBe(0.5);
  });

  it('play every take in turn and never repeat the take that played last', async () => {
    const { context, engine } = setup({
      slotOf: (id) => ({ ...delivered(id), voices: 99, cooldown: 0 }),
    });
    for (let index = 0; index < 12; index += 1) {
      engine.play('splash');
      await settle();
      context.sources.at(-1)?.end();
    }
    const paths = context.sources.map((source) => source.buffer?.path);
    expect(paths).toHaveLength(12);
    for (let index = 1; index < paths.length; index += 1) {
      expect(paths[index]).not.toBe(paths[index - 1]);
    }
    // A round of four takes plays each of the four once.
    expect(new Set(paths.slice(0, 4)).size).toBe(4);
  });

  it('stay silent and request nothing while the slot is not delivered', async () => {
    const { context, engine, load } = setup({
      slotOf: (id) => ({ ...soundSlotOf(id), available: false }),
    });
    engine.play('cable-snap');
    engine.setLoops('scene', ['music-town', 'ambience-town']);
    expect(await engine.bufferOf('engine-pickup')).toBeUndefined();
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(context.sources).toHaveLength(0);
  });

  it('stay silent and decode nothing on a muted channel', async () => {
    const { context, engine, load } = setup({ volumes: { ...VOLUMES, sfx: 0 } });
    engine.play('cable-snap');
    expect(await engine.bufferOf('engine-pickup')).toBeUndefined();
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(context.sources).toHaveLength(0);
  });

  it('drop a sound that loaded too late to answer anything, and a burst past the limit', async () => {
    // Slots without limits of their own, so only the engine's cap holds the burst.
    const { context, engine } = setup({
      slotOf: (id) => ({ ...delivered(id), voices: 99, cooldown: 0 }),
    });
    engine.play('cable-snap');
    context.currentTime = STALE_ONE_SHOT_SECONDS + 0.1;
    await settle();
    expect(context.sources).toHaveLength(0);

    // Many categories at once: the engine's cap holds the burst.
    const burst: SoundSlotId[] = [
      'ui-hover',
      'ui-click',
      'cable-snap',
      'rope-swing',
      'impact-stone',
      'impact-wood',
      'footstep-gravel',
      'footstep-grass',
      'animal-duck',
      'animal-dog',
      'gear-shift',
      'brakes',
      'traffic-brake',
      'traffic-horn-short',
      'thunder-distant',
      'owl-night',
      'distant-dog',
      'jingle-rare',
      'hinge-creak',
      'toast',
      'map-unfold',
    ];
    for (const id of burst) engine.play(id);
    await settle();
    expect(context.playing().length).toBeLessThanOrEqual(MAX_ONE_SHOTS);
    expect(engine.shotCount()).toBeLessThanOrEqual(MAX_ONE_SHOTS);
    for (const source of context.sources) source.end();
    expect(engine.shotCount()).toBe(0);
    engine.play('ui-hover');
    await settle();
    expect(engine.shotCount()).toBe(1);
    expect(context.sources.at(-1)?.buffer?.path).toMatch(/ui-hover/);
  });
});

describe('slot limits and loudness', () => {
  it('keep a slot within its voices and its cooldown', async () => {
    const { context, engine } = setup({
      slotOf: (id) => ({ ...delivered(id), voices: 1, cooldown: 0.5 }),
    });
    engine.play('cable-snap');
    engine.play('cable-snap');
    await settle();
    expect(context.sources).toHaveLength(1);
    context.sources[0]?.end();
    // Ended, but still inside the cooldown.
    context.currentTime = 0.3;
    engine.play('cable-snap');
    await settle();
    expect(context.sources).toHaveLength(1);
    context.currentTime = 0.6;
    engine.play('cable-snap');
    await settle();
    expect(context.sources).toHaveLength(2);
  });

  it('play a quieter copy through its own gain, and nothing at zero', async () => {
    const { context, engine, channelOf, channels } = setup();
    engine.play('vehicle-impact', { gain: 0.4 });
    engine.play('splash', { gain: 0 });
    await settle();
    expect(context.sources).toHaveLength(1);
    const [source] = context.sources;
    const [own] = [...(source?.outputs ?? [])] as FakeGain[];
    // The asked level at the crash category's gain over the bus.
    expect(own?.gain.value).toBeCloseTo(0.4 * categoryGain('impact'));
    expect(source && channelOf(source)).toBe(channels.sfx);
    expect(engine.debugState().played.map((entry) => entry.id)).toEqual(['vehicle-impact']);
  });
});

describe('spoken lines', () => {
  it('speak one line at a time on the voice channel, and report its length', async () => {
    const { context, engine, channelOf, channels } = setup();
    const first = engine.speak('/assets/audio/voice/vo-kid-claim.mp3', 'vo-kid-claim');
    await expect(first).resolves.toBe(10);
    const [line] = context.playing();
    expect(line && channelOf(line)).toBe(channels.voice);
    expect(engine.debugState().speaking).toBe('vo-kid-claim');
    await engine.speak('/assets/audio/voice/vo-mer-greeting.mp3', 'vo-mer-greeting');
    expect(line?.stoppedAt).toBeDefined();
    expect(context.playing().map((source) => source.buffer?.path)).toEqual([
      '/assets/audio/voice/vo-mer-greeting.mp3',
    ]);
    engine.hush();
    expect(context.playing()).toEqual([]);
    expect(engine.debugState().speaking).toBeUndefined();
  });

  it('stay silent with the voice muted, and cut a line off when it is muted', async () => {
    const { context, engine } = setup();
    await engine.speak('/assets/audio/voice/vo-kid-claim.mp3', 'vo-kid-claim');
    engine.setVolumes({ ...VOLUMES, voice: 0 });
    expect(context.playing()).toEqual([]);
    await expect(
      engine.speak('/assets/audio/voice/vo-kid-claim.mp3', 'vo-kid-claim'),
    ).resolves.toBeUndefined();
  });

  it('treat a missing file as a silent no-op, without errors in the console', async () => {
    const context = new FakeContext();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const engine = createAudioEngine({
      context: context as unknown as BaseAudioContext,
      destination: context.destination as unknown as AudioNode,
      volumes: VOLUMES,
      load: () => Promise.reject(new Error('The sound answered 404.')),
      slotOf: delivered,
    });
    engine.play('vehicle-impact');
    engine.setLoops('scene', ['ambience-town']);
    await expect(
      engine.speak('/assets/audio/voice/vo-kid-claim.mp3', 'vo-kid-claim'),
    ).resolves.toBeUndefined();
    await settle();
    expect(context.playing()).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });
});

describe('loops', () => {
  it('fade the beds of a new place in while the old ones fade out', async () => {
    const { context, engine, channelOf, channels } = setup();
    engine.setLoops('scene', ['music-town', 'ambience-town']);
    await settle();
    const town = context.playing();
    expect(town.map((source) => source.buffer?.path)).toEqual([
      '/assets/audio/music/music-town.mp3',
      '/assets/audio/ambience/ambience-town.mp3',
    ]);
    expect(town.every((source) => source.loop)).toBe(true);
    expect(town[0] && channelOf(town[0])).toBe(channels.music);
    expect(town[1] && channelOf(town[1])).toBe(channels.ambience);
    const townGain = [...(town[0]?.outputs ?? [])][0] as FakeGain;
    expect(townGain.gain.target).toBe(1);
    expect(townGain.gain.rampEnd).toBe(SCENE_FADE_SECONDS);

    context.currentTime = 30;
    engine.setLoops('scene', ['music-forest-lake', 'ambience-forest-lake']);
    await settle();
    expect(townGain.gain.target).toBe(0);
    expect(town.map((source) => source.stoppedAt)).toEqual([
      30 + SCENE_FADE_SECONDS,
      30 + SCENE_FADE_SECONDS,
    ]);
    expect(context.playing().map((source) => source.buffer?.path)).toEqual([
      '/assets/audio/music/music-forest-lake.mp3',
      '/assets/audio/ambience/ambience-forest-lake.mp3',
    ]);
  });

  it('keep a loop that stays wanted, and fade cue loops quickly', async () => {
    const { context, engine } = setup();
    engine.setLoops('cue', ['bubbles']);
    await settle();
    engine.setLoops('cue', ['bubbles']);
    await settle();
    expect(context.sources).toHaveLength(1);
    engine.setLoops('cue', ['reel-hand']);
    await settle();
    expect(context.sources[0]?.stoppedAt).toBe(CUE_FADE_SECONDS);
    expect(context.playing().map((source) => source.buffer?.path)).toEqual([
      '/assets/audio/sfx/reel-hand.mp3',
    ]);
  });

  it('stop the loops of a muted channel, and bring them back when it is turned up', async () => {
    const { context, engine, load } = setup({ volumes: { ...VOLUMES, music: 0 } });
    engine.setLoops('scene', ['music-town', 'ambience-town']);
    await settle();
    // The muted music is neither fetched nor decoded.
    expect(load).toHaveBeenCalledExactlyOnceWith('/assets/audio/ambience/ambience-town.mp3');

    engine.setVolumes({ ...VOLUMES, music: 0.4 });
    await settle();
    expect(context.playing().map((source) => source.buffer?.path)).toEqual([
      '/assets/audio/ambience/ambience-town.mp3',
      '/assets/audio/music/music-town.mp3',
    ]);

    engine.setVolumes({ ...VOLUMES, music: 0 });
    await settle();
    expect(context.playing().map((source) => source.buffer?.path)).toEqual([
      '/assets/audio/ambience/ambience-town.mp3',
    ]);
  });

  it('try a failed file once and stay silent for it', async () => {
    const context = new FakeContext();
    const load = vi.fn(() => Promise.reject(new Error('404')));
    const engine = createAudioEngine({
      context: context as unknown as BaseAudioContext,
      destination: context.destination as unknown as AudioNode,
      volumes: VOLUMES,
      load,
      slotOf: delivered,
      random: () => 0,
    });
    engine.setLoops('scene', ['music-town']);
    await settle();
    engine.setLoops('scene', ['music-town']);
    engine.play('music-town');
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(context.sources).toHaveLength(0);
  });

  it('give a positional sound the decoded file and the channel to connect to', async () => {
    const { engine, channels } = setup();
    const buffer = (await engine.bufferOf('engine-pickup')) as unknown as FakeBuffer | undefined;
    expect(buffer?.path).toBe('/assets/audio/sfx/engine-pickup.mp3');
    expect(engine.output('ambience')).toBe(channels.ambience);
    expect(engine.isAudible('sfx')).toBe(true);
  });
});
