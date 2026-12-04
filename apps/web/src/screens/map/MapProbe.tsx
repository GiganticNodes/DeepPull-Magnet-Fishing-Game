import { useEffect } from 'react';

import { useFrame } from '../../engine/host/engine-context.ts';
import { cameraHeading } from '../../systems/navigation/navigator.ts';
import { headingOf } from '../../systems/world-layout.ts';

/** After the cameras of the rigs have moved for the frame. */
const AFTER_CAMERAS = 100;
/** A camera looking this steeply down has no heading to speak of: the last one stays. */
const MIN_LEVEL_LENGTH = 0.05;

/**
 * The minimap's side inside the world canvas: each frame it writes the heading of the camera
 * that renders, so the minimap turns with the view (`systems/navigation/navigator.ts`). It
 * writes a number, nothing else, and allocates nothing.
 */
export function MapProbe() {
  useEffect(
    () => () => {
      cameraHeading.value = Number.NaN;
    },
    [],
  );
  useFrame(({ camera }) => {
    const forward = camera.forward;
    if (Math.hypot(forward.x, forward.z) < MIN_LEVEL_LENGTH) return;
    cameraHeading.value = headingOf(forward.x, forward.z);
  }, AFTER_CAMERAS);
  return null;
}
