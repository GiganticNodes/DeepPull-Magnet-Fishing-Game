import { describe, expect, it } from 'vitest';

import {
  FakeContext,
  FakeGain,
  type FakeBuffer,
  type FakeListener,
  type FakePanner,
} from './fake-audio.ts';
import { PositionalVoice, SpatialListener } from './spatial.ts';

const BUFFER = { path: 'engine.mp3', duration: 4 } satisfies FakeBuffer as unknown as AudioBuffer;

function setup() {
  const context = new FakeContext();
  const listener = new SpatialListener(context as unknown as BaseAudioContext);
  const voice = new PositionalVoice(listener);
  const [input, gain] = context.gains as [FakeGain, FakeGain];
  const [panner] = context.panners as [FakePanner];
  return { context, listener, voice, input, gain, panner };
}

describe('spatial listener', () => {
  it('leads its input to the speakers and leaves them on dispose', () => {
    const { context, listener, input } = setup();
    expect(listener.input).toBe(input);
    expect([...input.outputs]).toEqual([context.destination]);
    listener.dispose();
    expect(input.outputs.size).toBe(0);
  });

  it('glides the ears to a pose over the time since the last placement', () => {
    const { context, listener } = setup();
    context.currentTime = 2;
    listener.place({ x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 }, 0.25);
    const ears: FakeListener = context.listener;
    expect(listener.timeDelta).toBe(0.25);
    expect([ears.positionX.target, ears.positionY.target, ears.positionZ.target]).toEqual([
      1, 2, 3,
    ]);
    expect([ears.forwardX.target, ears.forwardY.target, ears.forwardZ.target]).toEqual([0, 0, -1]);
    expect([ears.upX.target, ears.upY.target, ears.upZ.target]).toEqual([0, 1, 0]);
    expect(ears.positionX.rampEnd).toBe(2.25);
    expect(ears.upZ.rampEnd).toBe(2.25);
  });

  it('uses the old setters where the browser has no listener parameters', () => {
    const calls: number[][] = [];
    const legacy = {
      setPosition: (...values: number[]) => calls.push(values),
      setOrientation: (...values: number[]) => calls.push(values),
    };
    const context = new FakeContext();
    Object.defineProperty(context, 'listener', { value: legacy });
    const listener = new SpatialListener(context as unknown as BaseAudioContext);
    listener.place({ x: 4, y: 5, z: 6 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0.1);
    expect(calls).toEqual([
      [4, 5, 6],
      [1, 0, 0, 0, 1, 0],
    ]);
  });
});

describe('positional voice', () => {
  it('plays through an HRTF panner and its own gain into the listener', () => {
    const { input, gain, panner, voice } = setup();
    expect(panner.panningModel).toBe('HRTF');
    expect([...panner.outputs]).toEqual([gain]);
    expect([...gain.outputs]).toEqual([input]);
    expect(voice.gain).toBe(gain);
  });

  it('takes the distance settings onto its panner', () => {
    const { panner, voice } = setup();
    voice.setDistanceModel('inverse').setRefDistance(6).setMaxDistance(250);
    expect(panner.distanceModel).toBe('inverse');
    expect(panner.refDistance).toBe(6);
    expect(panner.maxDistance).toBe(250);
  });

  it('loops its buffer from the start, once, until it stops', () => {
    const { context, panner, voice } = setup();
    voice.play();
    expect(context.sources).toHaveLength(0);

    context.currentTime = 3;
    voice.setLoop(true).setBuffer(BUFFER).play();
    voice.play();
    expect(context.sources).toHaveLength(1);
    const [source] = context.sources;
    expect(source?.buffer).toBe(BUFFER);
    expect(source?.loop).toBe(true);
    expect(source?.startedAt).toBe(3);
    expect(source?.offset).toBe(0);
    expect([...(source?.outputs ?? [])]).toEqual([panner]);
    expect(voice.isPlaying).toBe(true);

    context.currentTime = 5;
    voice.stop();
    expect(source?.stoppedAt).toBe(5);
    expect(source?.onended).toBeNull();
    expect(voice.isPlaying).toBe(false);
  });

  it('glides the pitch of a playing source and keeps it for the next play', () => {
    const { context, voice } = setup();
    voice.setPlaybackRate(0.85);
    expect(voice.getPlaybackRate()).toBe(0.85);
    voice.setBuffer(BUFFER).play();
    expect(context.sources[0]?.playbackRate.target).toBe(0.85);
    voice.setPlaybackRate(1.2);
    expect(context.sources[0]?.playbackRate.target).toBe(1.2);
    expect(voice.getPlaybackRate()).toBe(1.2);
  });

  it('moves only while it plays, over the listener time step', () => {
    const { context, listener, panner, voice } = setup();
    voice.place({ x: 9, y: 9, z: 9 }, { x: 0, y: 0, z: 1 });
    expect(panner.positionX.target).toBe(0);

    voice.setBuffer(BUFFER).play();
    context.currentTime = 1;
    listener.timeDelta = 0.5;
    voice.place({ x: 7, y: 8, z: 9 }, { x: 0, y: 0, z: 1 });
    expect([panner.positionX.target, panner.positionY.target, panner.positionZ.target]).toEqual([
      7, 8, 9,
    ]);
    expect([
      panner.orientationX.target,
      panner.orientationY.target,
      panner.orientationZ.target,
    ]).toEqual([0, 0, 1]);
    expect(panner.positionZ.rampEnd).toBe(1.5);
  });

  it('may end in another node than the listener, as the volume channels need', () => {
    const { context, gain, voice } = setup();
    const channel = new FakeGain();
    voice.gain.disconnect();
    voice.gain.connect(channel as unknown as AudioNode);
    expect([...gain.outputs]).toEqual([channel]);
    expect(context.destination.outputs.size).toBe(0);
  });
});
