import { DIALOGUE, packOutcomeWord, contentCode } from '@deeppull/game-data';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useActivityStore } from '../../state/activity-store.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useRecordBookStore, type OwnRecord } from '../../state/record-book.ts';
import { DEFAULT_VOLUME, useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { useFishingStore, type FishingCast } from '../fishing/fishing-store.ts';
import { useInteractionStore, type Interactable } from '../interaction/registry.ts';
import { useSubtitleStore } from '../interaction/subtitles.ts';
import { startDirector } from './director.ts';
import type { AudioEngine } from './engine.ts';
import { coinTicks } from './reward-mix.ts';
import { emitCoins, emitSound, setOutdoorConditions } from './sound-bus.ts';
import { useSpokenLine } from './voice.ts';

const SCOPE = '31337:0xgame:0xwallet';

function fakeEngine() {
  return {
    setVolumes: vi.fn<AudioEngine['setVolumes']>(),
    setMaster: vi.fn<AudioEngine['setMaster']>(),
    play: vi.fn<AudioEngine['play']>(),
    playSynth: vi.fn<AudioEngine['playSynth']>(),
    duckBed: vi.fn<AudioEngine['duckBed']>(),
    setLoops: vi.fn<AudioEngine['setLoops']>(),
    bufferOf: vi.fn<AudioEngine['bufferOf']>(),
    output: vi.fn<AudioEngine['output']>(),
    isAudible: vi.fn<AudioEngine['isAudible']>(() => true),
    dispose: vi.fn<AudioEngine['dispose']>(),
    speak: vi.fn<AudioEngine['speak']>(() => Promise.resolve(2)),
    hush: vi.fn<AudioEngine['hush']>(),
    debugState: vi.fn<AudioEngine['debugState']>(),
    takesOf: vi.fn<AudioEngine['takesOf']>(() => 1),
    delivered: vi.fn<AudioEngine['delivered']>(() => true),
    shotCount: vi.fn<AudioEngine['shotCount']>(() => 0),
    filter: vi.fn<AudioEngine['filter']>(),
    reverbSend: vi.fn<AudioEngine['reverbSend']>(),
    reverbIn: {} as GainNode,
    reverbOut: {} as GainNode,
    isDucking: vi.fn<AudioEngine['isDucking']>(() => false),
  } satisfies AudioEngine;
}

function record(id: bigint, opened: boolean): OwnRecord {
  return {
    id,
    lakeId: 3,
    cell: 5,
    toolClass: 2,
    vehicleClass: 2,
    capacityGrams: 50_000,
    cargoEpoch: 0,
    timestamp: 100,
    opened,
    exhibitState: 0,
    sold: false,
    result: 1,
    hooked: true,
    outcome: packOutcomeWord({ code: 55, grams: 80_000, value: 0 }),
    contentCode: opened ? contentCode(4, 2) : 0,
    handles: { outcome: '0x01', contentCode: '0x02' },
  };
}

let engine: ReturnType<typeof fakeEngine>;
let stop: () => void;

const played = (): string[] => engine.play.mock.calls.map(([id]) => id);
const lastLoops = (group: 'scene' | 'cue'): readonly string[] | undefined =>
  engine.setLoops.mock.calls.filter(([name]) => name === group).at(-1)?.[1];

beforeEach(() => {
  useWorldStore.getState().reset();
  usePlayerStore.getState().enter(SCOPE);
  useRecordBookStore.getState().enter(SCOPE);
  useActivityStore.setState({ activities: [] });
  useSubtitleStore.getState().clear();
  useInteractionStore.getState().setFocused(undefined);
  setOutdoorConditions({ night: false, rain: false });
  engine = fakeEngine();
  stop = startDirector(engine, document);
});

afterEach(() => {
  stop();
  usePlayerStore.getState().leave();
  useRecordBookStore.getState().leave();
  useSettingsStore.getState().setVolume('music', DEFAULT_VOLUME.music);
  document.body.replaceChildren();
});

describe('audio director', () => {
  it('starts with the volumes of the settings and the beds of Town', () => {
    expect(engine.setVolumes).toHaveBeenCalledWith(useSettingsStore.getState().volume);
    expect(engine.setMaster).toHaveBeenCalledWith(useSettingsStore.getState().master);
    expect(lastLoops('scene')).toEqual(['music-town', 'ambience-town']);
    useSettingsStore.getState().setVolume('music', 0.1);
    expect(engine.setVolumes).toHaveBeenLastCalledWith(
      expect.objectContaining({ music: 0.1 }) as unknown,
    );
  });

  it('crossfades to the beds of a new place, inside a counter, and at night', () => {
    useWorldStore.setState({ area: 2 });
    expect(lastLoops('scene')).toEqual(['music-forest-lake', 'ambience-forest-lake']);
    setOutdoorConditions({ night: true, rain: false });
    expect(lastLoops('scene')).toEqual([
      'music-forest-lake',
      'ambience-forest-lake',
      'ambience-night',
    ]);
    useWorldStore.setState({ area: 0 });
    usePlayerStore.getState().openPanel('museum');
    expect(lastLoops('scene')).toEqual(['music-museum', 'ambience-museum']);
    expect(played()).toContain('panel-open');
  });

  it('leaves a cast to the rig, and still sounds a failed action', () => {
    useWorldStore.setState({ area: 3, vehicleClass: 4 });
    const report = useActivityStore.getState().report;
    // The rig's timeline plays the cast as the screen shows it (`fishing-sounds.ts`).
    report('cast-machine', { action: 'cast', phase: 'preparing' }, 1);
    report('cast-machine', { action: 'cast', phase: 'pending' }, 2);
    report('cast-machine', { action: 'cast', phase: 'done' }, 3);
    expect(played()).toEqual([]);
    expect(lastLoops('cue')).toEqual([]);
    report('sell-machine', { action: 'sell', phase: 'failed' }, 4);
    expect(played().at(-1)).toBe('tx-failed');
  });

  it('sounds the shop bell and starts nothing on boarding: the vehicle does that', () => {
    usePlayerStore.getState().openPanel('merchant');
    expect(played()).toContain('shop-door-bell');
    useWorldStore.setState({ mode: 'driving' });
    expect(played()).not.toContain('engine-start');
  });

  it('plays the result of the player own cast once it is decrypted', () => {
    usePlayerStore.getState().rememberCatch({
      recordId: 4n,
      lakeId: 1,
      cell: 3,
      toolClass: 1,
      view: { kind: 'empty' },
      hooked: true,
    });
    expect(played()).toEqual(['magnet-empty', 'player-sigh']);
  });

  it('leaves the result of a cast the rig shows to the rig', () => {
    useFishingStore.setState({ cast: { startedAt: 0 } as FishingCast });
    usePlayerStore.getState().rememberCatch({
      recordId: 5n,
      lakeId: 1,
      cell: 3,
      toolClass: 1,
      view: { kind: 'empty' },
      hooked: true,
    });
    expect(played()).toEqual([]);
    useFishingStore.setState({ cast: undefined });
  });

  it('speaks the subtitle on screen and cuts it off when the line changes', async () => {
    useSubtitleStore
      .getState()
      .say([{ speaker: 'merchant', text: DIALOGUE.merchant.greeting, hold: false }], 'now');
    expect(engine.speak).toHaveBeenLastCalledWith(
      '/assets/audio/voice/vo-mer-greeting.mp3',
      'vo-mer-greeting',
    );
    const { key } = useSubtitleStore.getState().queue[0] ?? {};
    await Promise.resolve();
    expect(useSpokenLine.getState()).toEqual({ key, seconds: 2 });
    const hushes = engine.hush.mock.calls.length;
    // A line without a recording hushes the voice and speaks nothing.
    useSubtitleStore
      .getState()
      .say([{ speaker: 'merchant', text: 'A line nobody recorded.', hold: false }], 'now');
    expect(engine.hush.mock.calls.length).toBe(hushes + 1);
    expect(engine.speak).toHaveBeenCalledTimes(1);
    expect(useSpokenLine.getState().seconds).toBeUndefined();
  });

  it('barks when the player walks up to a character', () => {
    const at = (id: string): Interactable => ({
      id,
      position: { x: 0, z: 0 },
      radius: 2,
      label: id,
      onInteract: () => undefined,
    });
    useInteractionStore.getState().setFocused(at('character:kid'));
    expect(played().at(-1)).toBe('bark-kid');
    useInteractionStore.getState().setFocused(at('vehicle'));
    expect(played().at(-1)).toBe('bark-kid');
  });

  it('opens containers and reads scans from the record book after its first load', () => {
    const book = useRecordBookStore.getState();
    book.putRecords([record(0n, false)]);
    book.putScans([{ id: 0n, lakeId: 3, centerCell: 5, radius: 1, timestamp: 1, signals: [1] }]);
    // The first load says nothing.
    expect(played()).toEqual([]);
    book.markReady();
    useRecordBookStore.getState().putRecords([record(0n, true)]);
    expect(played()).toEqual(['safe-door', 'jingle-epic']);
    useRecordBookStore
      .getState()
      .putScans([{ id: 1n, lakeId: 3, centerCell: 6, radius: 1, timestamp: 2, signals: [0, 2] }]);
    expect(played().at(-1)).toBe('detector-valuable');
  });

  it('plays what other code asks for and the clicks of the interface', () => {
    emitSound('buy');
    expect(played()).toEqual(['buy']);
    const button = document.createElement('button');
    document.body.append(button);
    button.click();
    expect(played()).toEqual(['buy', 'ui-click']);
    const disabled = document.createElement('button');
    disabled.disabled = true;
    document.body.append(disabled);
    disabled.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(played()).toHaveLength(2);
  });

  it('lays the sparkle and the deep hit under a high tier jingle asked for by other code', () => {
    emitSound('jingle-legendary', { delay: 0.15 });
    const layers = engine.playSynth.mock.calls.map(([sound, options]) => [sound, options?.delay]);
    expect(layers).toEqual([
      ['boom', 0.15],
      ['shimmer', 0.2],
    ]);
    engine.playSynth.mockClear();
    emitSound('jingle-junk');
    expect(engine.playSynth).not.toHaveBeenCalled();
  });

  it('pours coins onto the counter, more for a bigger sum', () => {
    emitCoins(12);
    const few = engine.playSynth.mock.calls.length;
    expect(few).toBe(coinTicks(12).length);
    engine.playSynth.mockClear();
    emitCoins(4_000);
    expect(engine.playSynth.mock.calls.length).toBeGreaterThan(few);
    expect(engine.playSynth.mock.calls.every(([sound]) => sound === 'coin')).toBe(true);
    engine.playSynth.mockClear();
    emitCoins(0);
    expect(engine.playSynth).not.toHaveBeenCalled();
  });

  it('stops listening and silences its loops when stopped', () => {
    stop();
    expect(lastLoops('scene')).toEqual([]);
    expect(lastLoops('cue')).toEqual([]);
    engine.play.mockClear();
    emitSound('buy');
    useWorldStore.setState({ area: 4 });
    usePlayerStore.getState().openPanel('map');
    expect(engine.play).not.toHaveBeenCalled();
    stop = () => undefined;
  });
});
