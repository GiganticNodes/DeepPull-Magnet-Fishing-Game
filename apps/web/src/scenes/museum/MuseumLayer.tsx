import { Suspense, lazy } from 'react';

import { ErrorBoundary } from '../../app/ErrorBoundary.tsx';

/** The interior in its own chunk, like the world canvas: PlayCanvas loads with it (ADR 0010). */
const MuseumInterior = lazy(() =>
  import('./MuseumInterior.tsx').then((module) => ({ default: module.MuseumInterior })),
);

/**
 * The museum interior behind the museum panel: a full window layer under the DOM, in place of
 * the world, which waits while it shows. It is scenery for the panel, which reaches every action
 * on its own, so it is hidden from screen readers, and a device without WebGL simply shows the
 * panel without it.
 */
export function MuseumLayer() {
  return (
    <div className="dp-world" aria-hidden="true">
      <ErrorBoundary fallback={null}>
        <Suspense fallback={null}>
          <MuseumInterior />
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}
