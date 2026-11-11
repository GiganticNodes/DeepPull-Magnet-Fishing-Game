import { useFrame } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { Vector3, type DirectionalLight } from 'three';

import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';

export interface SunProps {
  /** Unit vector from the ground toward the sun. */
  readonly direction: readonly [number, number, number];
  readonly color: string;
  readonly intensity: number;
}

/** How far from the camera the shadows are centered at most, in meters. */
const SHADOW_FOCUS_METERS = 60;
/** How far the light sits from the point it shines on. */
const SUN_DISTANCE = 200;

// Scratch vectors of the frame loop: one sun exists, and nothing here allocates per frame.
const VIEW = new Vector3();
const FOCUS = new Vector3();
const TOWARD_SUN = new Vector3();

/**
 * The one sun of the world (ADR 0003): a directional light whose shadow map has the size of the
 * quality preset (2048 on high, 1024 on medium, none on low) and covers only the area the
 * camera looks at. The shadow camera follows that point in steps of one shadow texel, so
 * shadows do not shimmer while the camera moves.
 */
export function Sun({ direction, color, intensity }: SunProps) {
  const light = useRef<DirectionalLight>(null);
  const quality = useWorldStore((state) => state.quality);
  const { shadowMapSize, shadowReach } = QUALITY_PRESETS[quality];

  useEffect(() => {
    const sun = light.current;
    if (sun === null) return;
    sun.castShadow = shadowMapSize > 0;
    if (shadowMapSize === 0) return;
    // A new size needs a new shadow map: three creates it at the next render.
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    const shadowCamera = sun.shadow.camera;
    shadowCamera.left = -shadowReach;
    shadowCamera.right = shadowReach;
    shadowCamera.top = shadowReach;
    shadowCamera.bottom = -shadowReach;
    shadowCamera.near = 1;
    shadowCamera.far = SUN_DISTANCE * 2;
    shadowCamera.updateProjectionMatrix();
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
  }, [shadowMapSize, shadowReach]);

  useFrame(({ camera }) => {
    const sun = light.current;
    if (sun === null) return;
    // The point on the ground the camera looks at, no farther than the shadow focus distance.
    camera.getWorldDirection(VIEW);
    const reach =
      VIEW.y < -0.05
        ? Math.min(-camera.position.y / VIEW.y, SHADOW_FOCUS_METERS)
        : SHADOW_FOCUS_METERS;
    FOCUS.copy(camera.position).addScaledVector(VIEW, reach).setY(0);
    if (shadowMapSize > 0) {
      const texel = (2 * shadowReach) / shadowMapSize;
      FOCUS.set(Math.round(FOCUS.x / texel) * texel, 0, Math.round(FOCUS.z / texel) * texel);
    }
    TOWARD_SUN.set(direction[0], direction[1], direction[2]).normalize();
    sun.position.copy(FOCUS).addScaledVector(TOWARD_SUN, SUN_DISTANCE);
    sun.target.position.copy(FOCUS);
    sun.target.updateMatrixWorld();
  });

  return <directionalLight ref={light} color={color} intensity={intensity} />;
}
