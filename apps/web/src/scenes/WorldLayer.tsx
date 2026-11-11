import { Suspense, lazy } from 'react';

import { ErrorBoundary } from '../app/ErrorBoundary.tsx';
import { DebugOverlay } from '../screens/debug/DebugOverlay.tsx';

/** The world canvas in its own chunk: three, React Three Fiber, and Rapier load with it. */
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
 * readers, and a device without WebGL simply plays without it.
 */
export function WorldLayer({ paused }: WorldLayerProps) {
  return (
    <>
      <div className={paused ? 'dp-world dp-world--paused' : 'dp-world'} aria-hidden="true">
        <ErrorBoundary fallback={null}>
          <Suspense fallback={null}>
            <WorldCanvas paused={paused} />
          </Suspense>
        </ErrorBoundary>
      </div>
      <DebugOverlay />
    </>
  );
}
