import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useState } from 'react';

import { ErrorBoundary } from '../app/ErrorBoundary.tsx';
import { DebugOverlay } from '../screens/debug/DebugOverlay.tsx';
import { WorldLoading } from '../screens/loading/WorldLoading.tsx';
import { WorldProblem } from '../screens/world-problem/WorldProblem.tsx';
import { useWorldLoadStore } from '../state/world-load-store.ts';
import { reloadsPage, worldFailureOf, type WorldFailure } from './world-failure.ts';

/** The world canvas in its own chunk: PlayCanvas and Rapier load with it (ADR 0010). */
const WorldCanvas = lazy(() =>
  import('./WorldCanvas.tsx').then((module) => ({ default: module.WorldCanvas })),
);

export interface WorldLayerProps {
  /** True while another canvas is open: the world neither renders nor shows. */
  readonly paused: boolean;
}

/**
 * The 3D world behind the screens: a full window layer under the DOM. Its chunk loads after
 * the player reached the game board, so the landing page stays small (ADR 0003). The world is
 * scenery for the panels, which reach every action on their own, so it is hidden from screen
 * readers. Until every model of the starting view is placed, the loading screen covers it
 * (`systems/world-readiness.ts`), so the world appears whole, never as stand-ins.
 *
 * When the world cannot be shown (no WebGL 2, a file of it did not load, the scene crashed, or
 * the WebGL context was lost for good), the loading screen gives way to the panels and a small
 * note over the world area says so with "Reload the 3D view" (`world-failure.ts`, bug 149),
 * never a blank page color behind the HUD.
 */
export function WorldLayer({ paused }: WorldLayerProps) {
  const [failure, setFailure] = useState<WorldFailure>();
  // Each new world mounts afresh: a new canvas, a new WebGL context, and a new scene.
  const [attempt, setAttempt] = useState(0);

  // Each world starts behind the loading screen: a reload, a renewed session, a new player.
  useLayoutEffect(() => {
    useWorldLoadStore.getState().begin();
  }, [attempt]);

  // A world that cannot show gives the panels the window at once.
  useEffect(() => {
    if (failure !== undefined) useWorldLoadStore.getState().skip();
  }, [failure]);

  const onCrash = useCallback((error: unknown) => {
    setFailure(worldFailureOf(error));
  }, []);
  const onContextFailure = useCallback(() => {
    setFailure('context');
  }, []);
  const reload = useCallback(() => {
    if (failure !== undefined && reloadsPage(failure)) {
      window.location.reload();
      return;
    }
    setFailure(undefined);
    setAttempt((value) => value + 1);
  }, [failure]);

  return (
    <>
      <div className={paused ? 'dp-world dp-world--paused' : 'dp-world'} aria-hidden="true">
        {failure === undefined ? (
          <ErrorBoundary key={attempt} fallback={null} onCrash={onCrash}>
            <Suspense fallback={null}>
              <WorldCanvas paused={paused} onContextFailure={onContextFailure} />
            </Suspense>
          </ErrorBoundary>
        ) : null}
      </div>
      {failure === undefined ? null : (
        <WorldProblem failure={failure} onReload={reload} hidden={paused} />
      )}
      <WorldLoading hidden={paused} />
      <DebugOverlay />
    </>
  );
}
