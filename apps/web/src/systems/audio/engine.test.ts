import { describe, expect, it, vi } from 'vitest';

import { soundSlotOf, type SoundSlot, type SoundSlotId } from '../../assets/manifest.ts';
import {
  CUE_FADE_SECONDS,
  MAX_ONE_SHOTS,
  SCENE_FADE_SECONDS,
  STALE_ONE_SHOT_SECONDS,
  createAudioEngine,
} from './engine.ts';
import { FakeContext, settle, type FakeBuffer, type FakeGain } from './fake-audio.ts';
import { channelGain, isAudible, type Volumes } from './mixing.ts';

const VOLUMES: Volumes = { music: 0.5, sfx: 1, ambience: 0.8 };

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
    return context.gains.indexOf(next) < 3 ? next : channelOf(next);
  };
  const [music, sfx, ambience] = context.gains;
  return { context, engine, load, channelOf, channels: { music, sfx, ambience } };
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

  it('feeds three channel gains from the volumes into the listener', () => {
    const { context, engine, channels } = setup();
    expect(channels.music?.gain.value).toBe(0.25);
    expect(channels.sfx?.gain.value).toBe(1);
    expect(channels.ambience?.gain.value).toBeCloseTo(0.64);
    for (const channel of Object.values(channels)) {
      expect(channel?.outputs.has(context.destination)).toBe(true);
    }
    engine.setVolumes({ music: 1, sfx: 0.5, ambience: 0 });
    expect(channels.music?.gain.target).toBe(1);
    expect(channels.sfx?.gain.target).toBe(0.25);
    expect(channels.ambience?.gain.target).toBe(0);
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

  it('never repeat the variation that played last', async () => {
    const { context, engine } = setup();
    for (let index = 0; index < 3; index += 1) {
      engine.play('splash');
      await settle();
    }
    expect(context.sources.map((source) => source.buffer?.path)).toEqual([
      '/assets/audio/sfx/splash-1.mp3',
      '/assets/audio/sfx/splash-2.mp3',
      '/assets/audio/sfx/splash-1.mp3',
    ]);
  });

  it('stay silent and request nothing while the slot is not delivered', async () => {
    const { context, engine, load } = setup({ slotOf: soundSlotOf });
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
    const { context, engine } = setup();
    engine.play('cable-snap');
    context.currentTime = STALE_ONE_SHOT_SECONDS + 0.1;
    await settle();
    expect(context.sources).toHaveLength(0);

    for (let index = 0; index < MAX_ONE_SHOTS + 5; index += 1) engine.play('ui-hover');
    await settle();
    expect(context.sources).toHaveLength(MAX_ONE_SHOTS);
    for (const source of context.sources) source.end();
    engine.play('ui-hover');
    await settle();
    expect(context.sources).toHaveLength(MAX_ONE_SHOTS + 1);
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
