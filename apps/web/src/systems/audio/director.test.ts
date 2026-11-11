import { packOutcomeWord, contentCode } from '@deeppull/game-data';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useActivityStore } from '../../state/activity-store.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useRecordBookStore, type OwnRecord } from '../../state/record-book.ts';
import { DEFAULT_VOLUME, useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { startDirector } from './director.ts';
import type { AudioEngine } from './engine.ts';
import { emitSound, setOutdoorConditions } from './sound-bus.ts';

const SCOPE = '31337:0xgame:0xwallet';

function fakeEngine() {
  return {
    setVolumes: vi.fn<AudioEngine['setVolumes']>(),
    play: vi.fn<AudioEngine['play']>(),
    setLoops: vi.fn<AudioEngine['setLoops']>(),
    bufferOf: vi.fn<AudioEngine['bufferOf']>(),
    output: vi.fn<AudioEngine['output']>(),
    isAudible: vi.fn<AudioEngine['isAudible']>(() => true),
    dispose: vi.fn<AudioEngine['dispose']>(),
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
    result: 1,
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

  it('follows a cast phase by phase and stops its loop when it ends', () => {
    useWorldStore.setState({ area: 3, vehicleClass: 4 });
    const report = useActivityStore.getState().report;
    report('cast-machine', { action: 'cast', phase: 'preparing' }, 1);
    expect(played()).toEqual(['crane-creak']);
    expect(lastLoops('cue')).toEqual(['hydraulic-pump']);
    report('cast-machine', { action: 'cast', phase: 'pending' }, 2);
    expect(played()).toEqual(['crane-creak', 'splash']);
    expect(lastLoops('cue')).toEqual(['electromagnet-hum']);
    // A report of the same phase plays nothing again.
    report('cast-machine', { action: 'cast', phase: 'pending' }, 3);
    expect(played()).toHaveLength(2);
    report('cast-machine', { action: 'cast', phase: 'done' }, 4);
    expect(lastLoops('cue')).toEqual([]);
    report('sell-machine', { action: 'sell', phase: 'failed' }, 5);
    expect(played().at(-1)).toBe('tx-failed');
  });

  it('plays the result of the player own cast once it is decrypted', () => {
    usePlayerStore.getState().rememberCatch({
      recordId: 4n,
      lakeId: 1,
      cell: 3,
      toolClass: 1,
      view: { kind: 'empty' },
    });
    expect(played()).toEqual(['magnet-empty']);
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
