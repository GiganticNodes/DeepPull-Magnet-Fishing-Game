import type { AppBase } from 'playcanvas';
import { useLayoutEffect, useRef } from 'react';

import { standInsShown } from '../assets/fallback-report.ts';
import { loadModel } from '../assets/loaders.ts';
import { loadTrackerOf } from '../assets/load-tracker.ts';
import { assetUrl, modelSlotOf } from '../assets/manifest.ts';
import { useEngine, useFrame } from '../engine/host/engine-context.ts';
import { useLocationStore } from '../state/location-store.ts';
import { useWorldLoadStore } from '../state/world-load-store.ts';
import { useWorldStore } from '../state/world-store.ts';
import { startGate, stepGate, type GateState } from '../systems/world-readiness.ts';
import { locationsToPrefetch, worldStartSet, type StartView } from './world-start-set.ts';

/** The applications whose scene inside the physics world is mounted. */
const mountedWorlds = new WeakSet<AppBase>();

/**
 * Marks the scene inside the physics world as mounted. Render it inside `Physics`, after the
 * player, the vehicle, Town, and the region: it mounts once nothing above it suspends.
 */
export function WorldMounted() {
  const { app } = useEngine();
  useLayoutEffect(() => {
    mountedWorlds.add(app);
    return () => {
      mountedWorlds.delete(app);
    };
  }, [app]);
  return null;
}

function startView(): StartView {
  const { area, vehicleClass, cosmeticsEquipped, trip } = useWorldStore.getState();
  return { area, vehicleClass, cosmeticsEquipped, trip };
}

/** Asks for the fishing locations the player will see soon (`locationsToPrefetch`). */
function prefetchLocations(view: StartView): void {
  const { request } = useLocationStore.getState();
  for (const slug of locationsToPrefetch(view)) request(slug);
}

interface DevWindow {
  __deepPullWorldLoad?: unknown;
}

/** In development: how long the world took and what it could not show, for the console. */
function reportReady(app: AppBase, gate: GateState): void {
  if (!import.meta.env.DEV) return;
  const counts = loadTrackerOf(app).counts();
  const standIns = Object.fromEntries(standInsShown());
  const report = {
    // From the moment the game board asked for the world, its chunk and engine included.
    loadMs: Math.round(useWorldLoadStore.getState().loadMs ?? 0),
    timedOut: gate.timedOut,
    files: counts.started,
    failed: counts.failed,
    pending: counts.pending,
    standIns,
  };
  (window as DevWindow).__deepPullWorldLoad = report;
  console.info(`The world is whole after ${report.loadMs} ms (${report.files} files).`);
  if (report.failed.length > 0 || Object.keys(standIns).length > 0 || gate.timedOut) {
    console.warn('The world shows without some models.', report);
  }
}

/**
 * The readiness gate of one world (`systems/world-readiness.ts`): starts loading the start set
 * at once, in parallel with the physics engine, asks for the locations the player is at or
 * heading to, and reports the phase and the progress to the loading screen every frame until
 * the world is whole. Later trips ask for their locations as they start. Writes the loading
 * store only when the shown percent or the phase changes (a hundred writes at most).
 */
export function WorldReadiness() {
  const { app } = useEngine();
  const gate = useRef<GateState | undefined>(undefined);

  useLayoutEffect(() => {
    gate.current = startGate(performance.now());
    const view = startView();
    for (const id of worldStartSet(view)) void loadModel(app, assetUrl(modelSlotOf(id).path));
    prefetchLocations(view);
    // Each new trip asks for its destination (and the creek it crosses) as it starts.
    const stop = useWorldStore.subscribe((state, previous) => {
      if (state.trip !== previous.trip || state.area !== previous.area)
        prefetchLocations(startView());
    });
    return () => {
      stop();
      gate.current = undefined;
    };
  }, [app]);

  useFrame(() => {
    const current = gate.current;
    if (current === undefined || current.phase === 'ready') return;
    const tracker = loadTrackerOf(app);
    const next = stepGate(current, {
      now: performance.now(),
      mounted: mountedWorlds.has(app),
      started: tracker.started,
      settled: tracker.settled,
    });
    gate.current = next;
    useWorldLoadStore.getState().report(next.phase, next.progress);
    if (next.phase === 'ready') reportReady(app, next);
  });

  return null;
}
