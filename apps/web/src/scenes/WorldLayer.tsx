import { Suspense, lazy, useEffect, useLayoutEffect } from 'react';

import { ErrorBoundary } from '../app/ErrorBoundary.tsx';
import { DebugOverlay } from '../screens/debug/DebugOverlay.tsx';
import { WorldLoading } from '../screens/loading/WorldLoading.tsx';
import { useWorldLoadStore } from '../state/world-load-store.ts';

/** The world canvas in its own chunk: PlayCanvas and Rapier load with it (ADR 0010). */
const WorldCanvas = lazy(() =>
  import('./WorldCanvas.tsx').then((module) => ({ default: module.WorldCanvas })),
);

/** Shown when the world cannot render (no WebGL): the loading screen gives way to the panels. */
function WorldUnavailable() {
  useEffect(() => {
    useWorldLoadStore.getState().skip();
  }, []);
  return null;
}

export interface WorldLayerProps {
  /** True while another canvas is open: the world neither renders nor shows. */
  readonly paused: boolean;
}

/**
 * The 3D world behind the screens: a full window layer under the DOM. Its chunk loads after
 * the player reached the game board, so the landing page stays small (ADR 0003). The world is
 * scenery for the panels, which reach every action on their own, so it is hidden from screen
 * readers, and a device without WebGL simply plays without it. Until every model of the starting
 * view is placed, the loading screen covers it (`systems/world-readiness.ts`), so the world
 * appears whole, never as stand-ins.
 */
export function WorldLayer({ paused }: WorldLayerProps) {
  // Each world starts behind the loading screen: a reload, a renewed session, a new player.
  useLayoutEffect(() => {
    useWorldLoadStore.getState().begin();
  }, []);
  return (
    <>
      <div className={paused ? 'dp-world dp-world--paused' : 'dp-world'} aria-hidden="true">
        <ErrorBoundary fallback={<WorldUnavailable />}>
          <Suspense fallback={null}>
            <WorldCanvas paused={paused} />
          </Suspense>
        </ErrorBoundary>
      </div>
      <WorldLoading hidden={paused} />
      <DebugOverlay />
    </>
  );
}
