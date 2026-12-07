import type { SoundSlotId } from '../../assets/manifest.ts';
import { useActivityStore, type Activity } from '../../state/activity-store.ts';
import { useEdgeHintStore } from '../../state/edge-hint-store.ts';
import { useNavigationStore } from '../../state/navigation-store.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useRecordBookStore } from '../../state/record-book.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { vehicleTelemetry } from '../driving/telemetry.ts';
import { useFishingStore } from '../fishing/fishing-store.ts';
import { useInteractionStore } from '../interaction/registry.ts';
import { useSubtitleStore } from '../interaction/subtitles.ts';
import type { WorldArea } from '../world-sync.ts';
import { openingCue, outcomeCue, panelCue, phaseCue, scanCue, type SoundCue } from './cues.ts';
import type { AudioEngine } from './engine.ts';
import { heardArea } from './heard-place.ts';
import { takeOpeningClaim } from './opening-claims.ts';
import { coinParts, jingleTier, stingParts } from './reward-mix.ts';
import {
  onCoinRequest,
  onOutdoorConditions,
  onSoundRequest,
  outdoorConditions,
} from './sound-bus.ts';
import { soundscapeOf } from './soundscape.ts';
import { barkOf, spokenFileOf, useSpokenLine } from './voice.ts';
import { WeatherSounds } from './weather-sounds.ts';

/**
 * Connects the game to the audio engine: the settings volumes, the music and ambience of the
 * place, the sounds of chain actions and of the player's own decrypted results, the panels, the
 * clicks of the interface, the characters' voices (the spoken subtitle and the bark of a
 * character walked up to), the fishing controls, hints and
 * waypoints, the weather now and then, and the sounds other code asks for. Everything is a store
 * subscription or a DOM listener, but for a look twice a second at where the player stands:
 * nothing runs per frame.
 */

/** How often the director looks where the player stands, in milliseconds. */
const HEARD_PLACE_MS = 500;
/** Quarry Lake: the wind blows over its open stone (PRD 16.3). */
const QUARRY_LAKE = 4;

/** The most coins one cascade ticks (a big sale pours longer than a find's value). */
const SALE_COIN_TICKS = 16;

/** The interface elements whose press clicks. */
const CLICKABLE = 'button:not(:disabled), [role="button"]:not([aria-disabled="true"])';
/** The interface elements whose hover ticks: the icon buttons of the dock and the sheets. */
const HOVERABLE = '.dp-icon-button:not(:disabled)';

function sameList(a: readonly SoundSlotId[], b: readonly SoundSlotId[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * Starts the audio of the game on `engine`.
 *
 * @param doc The document whose clicks and hovers make the interface sounds.
 * @returns A function that stops every subscription.
 */
export function startDirector(engine: AudioEngine, doc: Document = document): () => void {
  const stops: (() => void)[] = [];
  /** A tier's jingle gets its sparkle and deep hit laid under it (`stingParts`). */
  const layStingParts = (id: SoundSlotId, delay: number): void => {
    const tier = jingleTier(id);
    if (tier === undefined) return;
    for (const part of stingParts(tier)) {
      engine.playSynth(part.sound, {
        variant: part.variant,
        gain: part.gain,
        delay: delay + part.delay,
      });
    }
  };
  const playCues = (cues: readonly SoundCue[]): void => {
    for (const cue of cues) {
      engine.play(cue.id, { delay: cue.delay, gain: cue.gain, rate: cue.rate });
      layStingParts(cue.id, cue.delay);
    }
  };

  // Volumes.
  stops.push(
    useSettingsStore.subscribe((state, previous) => {
      if (state.volume !== previous.volume) engine.setVolumes(state.volume);
      if (state.master !== previous.master) engine.setMaster(state.master);
    }),
  );
  engine.setVolumes(useSettingsStore.getState().volume);
  engine.setMaster(useSettingsStore.getState().master);

  // The music and ambience of the place the player stands in (`heard-place.ts`), looked at a
  // few times per second: the walk and the drive move between places without a store change.
  let scene: readonly SoundSlotId[] = [];
  let heard: WorldArea | undefined;
  const heardNow = (): WorldArea => {
    const world = useWorldStore.getState();
    return heardArea(
      world.area,
      world.mode,
      { present: playerState.onFoot, x: playerState.x, z: playerState.z },
      vehicleTelemetry,
    );
  };
  const updateScene = (): void => {
    const world = useWorldStore.getState();
    heard = heardNow();
    const next = soundscapeOf({
      area: heard,
      destination: world.trip?.to ?? (world.area === 'road' ? undefined : world.area),
      panel: usePlayerStore.getState().panel,
      conditions: outdoorConditions(),
    });
    if (sameList(next, scene)) return;
    scene = next;
    engine.setLoops('scene', next);
  };
  stops.push(
    useWorldStore.subscribe((state, previous) => {
      if (state.area !== previous.area || state.trip?.to !== previous.trip?.to) updateScene();
    }),
    onOutdoorConditions(updateScene),
  );
  const weather = new WeatherSounds(Math.random);
  const placeTimer = setInterval(() => {
    if (heardNow() !== heard) updateScene();
    const thunderAndWind = weather.step({
      now: performance.now() / 1_000,
      conditions: outdoorConditions(),
      outdoors: usePlayerStore.getState().panel === undefined,
      windy: heard === 'road' || heard === QUARRY_LAKE,
    });
    for (const id of thunderAndWind) engine.play(id);
  }, HEARD_PLACE_MS);
  stops.push(() => {
    clearInterval(placeTimer);
  });
  updateScene();

  // Chain actions, phase by phase (PRD 13.3). An action seen at the start plays its loop but
  // not the sounds of a phase that began before audio ran.
  const phases = new Map<string, string>();
  const onActivities = (activities: readonly Activity[], announce: boolean): void => {
    const loops: SoundSlotId[] = [];
    const present = new Set<string>();
    for (const activity of activities) {
      present.add(activity.id);
      const cue = phaseCue(activity.action, activity.phase);
      const key = `${activity.action}:${activity.phase}`;
      if (phases.get(activity.id) !== key) {
        phases.set(activity.id, key);
        if (announce) playCues(cue.once);
      }
      if (cue.loop !== undefined) loops.push(cue.loop);
    }
    for (const id of [...phases.keys()]) if (!present.has(id)) phases.delete(id);
    engine.setLoops('cue', loops);
  };
  stops.push(
    useActivityStore.subscribe((state, previous) => {
      if (state.activities !== previous.activities) onActivities(state.activities, true);
    }),
  );
  onActivities(useActivityStore.getState().activities, false);

  // The player's own cast results, once decrypted, and the panels.
  stops.push(
    usePlayerStore.subscribe((state, previous) => {
      if (state.catches !== previous.catches && state.scope === previous.scope) {
        const newest = state.catches[0];
        // A cast the rig shows plays its result as the rig brings it up (`fishing-sounds.ts`).
        if (
          newest !== undefined &&
          newest.recordId !== previous.catches[0]?.recordId &&
          useFishingStore.getState().cast === undefined
        ) {
          playCues(outcomeCue(newest.view, newest.toolClass));
        }
      }
      if (state.panel !== previous.panel) {
        playCues(panelCue(previous.panel, state.panel));
        updateScene();
      }
    }),
  );

  // Openings and scans, from the record book. Its first load and a change of player say
  // nothing: only what happens while the player plays.
  stops.push(
    useRecordBookStore.subscribe((state, previous) => {
      if (!state.ready || !previous.ready || state.scope !== previous.scope) return;
      if (state.records !== previous.records) {
        for (let index = 0; index < state.records.length; index += 1) {
          const record = state.records[index];
          const before = previous.records[index];
          if (record?.opened === true && before !== undefined && !before.opened) {
            // A container reveal on screen plays it with its burst (`opening-claims.ts`).
            if (!takeOpeningClaim()) playCues(openingCue(record));
          }
        }
      }
      for (let index = previous.scans.length; index < state.scans.length; index += 1) {
        const scan = state.scans[index];
        if (scan !== undefined) playCues([scanCue(scan)]);
      }
    }),
  );

  // Sounds other code asks for.
  stops.push(
    onSoundRequest((id, options) => {
      engine.play(id, options);
      layStingParts(id, options.delay ?? 0);
    }),
    // Coins added to the balance pour onto the counter, more for more.
    onCoinRequest((value) => {
      for (const part of coinParts(value, SALE_COIN_TICKS)) {
        engine.playSynth('coin', {
          variant: part.variant,
          gain: part.gain,
          delay: part.delay,
          rate: part.rate,
        });
      }
    }),
  );

  // The characters' voices: the recording of the subtitle on screen (cut off when the line
  // changes), and a bark when the player walks up to a character.
  let spokenKey: number | undefined;
  const speakSubtitle = (): void => {
    const line = useSubtitleStore.getState().queue[0];
    if (line?.key === spokenKey) return;
    spokenKey = line?.key;
    engine.hush();
    useSpokenLine.setState({ key: undefined, seconds: undefined });
    if (line === undefined) return;
    const file = spokenFileOf(line.speaker, line.text);
    if (file === undefined) return;
    const { key } = line;
    void engine.speak(file.path, file.lineId).then((seconds) => {
      if (seconds !== undefined && spokenKey === key) useSpokenLine.setState({ key, seconds });
    });
  };
  stops.push(useSubtitleStore.subscribe(speakSubtitle));
  speakSubtitle();
  stops.push(
    useInteractionStore.subscribe((state, previous) => {
      if (state.focused?.id === previous.focused?.id) return;
      const bark = barkOf(state.focused?.id);
      if (bark !== undefined) engine.play(bark);
    }),
  );

  // The fishing controls: a refused throw, and a change of magnet while fishing.
  stops.push(
    useFishingStore.subscribe((state, previous) => {
      if (state.refused !== undefined && state.refused !== previous.refused) {
        engine.play('ui-denied');
      }
      if (
        state.lakeId !== undefined &&
        previous.tool !== undefined &&
        state.tool !== undefined &&
        state.tool !== previous.tool
      ) {
        engine.play('magnet-switch');
      }
    }),
  );

  // A HUD hint appears; a waypoint is set on the map.
  stops.push(
    useEdgeHintStore.subscribe((state, previous) => {
      if (state.hint !== undefined && state.hint !== previous.hint) engine.play('toast');
    }),
    useNavigationStore.subscribe((state, previous) => {
      if (state.waypoint !== undefined && state.waypoint !== previous.waypoint) {
        engine.play('waypoint-set');
      }
    }),
  );

  // Clicks and hovers of the interface (PRD 16.2, UI).
  let hovered: Element | null = null;
  const onClick = (event: MouseEvent): void => {
    if (event.target instanceof Element && event.target.closest(CLICKABLE) !== null) {
      engine.play('ui-click');
    }
  };
  const onHover = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse' || !(event.target instanceof Element)) return;
    const button = event.target.closest(HOVERABLE);
    if (button !== null && button !== hovered) engine.play('ui-hover');
    hovered = button;
  };
  doc.addEventListener('click', onClick, { capture: true, passive: true });
  doc.addEventListener('pointerover', onHover, { passive: true });
  stops.push(() => {
    doc.removeEventListener('click', onClick, { capture: true });
    doc.removeEventListener('pointerover', onHover);
  });

  return () => {
    for (const stop of stops) stop();
    engine.hush();
    useSpokenLine.setState({ key: undefined, seconds: undefined });
    engine.setLoops('cue', []);
    engine.setLoops('scene', []);
  };
}
