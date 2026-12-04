import type { SoundSlotId } from '../../assets/manifest.ts';
import { useActivityStore, type Activity } from '../../state/activity-store.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useRecordBookStore } from '../../state/record-book.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { vehicleTelemetry } from '../driving/telemetry.ts';
import type { WorldArea } from '../world-sync.ts';
import {
  castTool,
  openingCue,
  outcomeCue,
  panelCue,
  phaseCue,
  scanCue,
  type SoundCue,
} from './cues.ts';
import type { AudioEngine } from './engine.ts';
import { heardArea } from './heard-place.ts';
import { onOutdoorConditions, onSoundRequest, outdoorConditions } from './sound-bus.ts';
import { soundscapeOf } from './soundscape.ts';

/**
 * Connects the game to the audio engine: the settings volumes, the music and ambience of the
 * place, the sounds of chain actions and of the player's own decrypted results, the panels, the
 * clicks of the interface, and the sounds other code asks for. Everything is a store
 * subscription or a DOM listener, but for a look twice a second at where the player stands:
 * nothing runs per frame.
 */

/** How often the director looks where the player stands, in milliseconds. */
const HEARD_PLACE_MS = 500;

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
  const playCues = (cues: readonly SoundCue[]): void => {
    for (const cue of cues) engine.play(cue.id, { delay: cue.delay });
  };

  // Volumes.
  stops.push(
    useSettingsStore.subscribe((state, previous) => {
      if (state.volume !== previous.volume) engine.setVolumes(state.volume);
    }),
  );
  engine.setVolumes(useSettingsStore.getState().volume);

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
  const placeTimer = setInterval(() => {
    if (heardNow() !== heard) updateScene();
  }, HEARD_PLACE_MS);
  stops.push(() => {
    clearInterval(placeTimer);
  });
  updateScene();

  // Chain actions, phase by phase (PRD 13.3). An action seen at the start plays its loop but
  // not the sounds of a phase that began before audio ran.
  const phases = new Map<string, string>();
  const onActivities = (activities: readonly Activity[], announce: boolean): void => {
    const world = useWorldStore.getState();
    const tool = castTool(world.vehicleClass, world.area);
    const loops: SoundSlotId[] = [];
    const present = new Set<string>();
    for (const activity of activities) {
      present.add(activity.id);
      const cue = phaseCue(activity.action, activity.phase, tool);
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
        if (newest !== undefined && newest.recordId !== previous.catches[0]?.recordId) {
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
            playCues(openingCue(record));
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
    onSoundRequest((id) => {
      engine.play(id);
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
    engine.setLoops('cue', []);
    engine.setLoops('scene', []);
  };
}
