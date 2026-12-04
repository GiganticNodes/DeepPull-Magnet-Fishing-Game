import { useParent } from '@playcanvas/react/hooks';
import { BoundingBox, Color, Entity, SHADOW_PCF3_32F, Vec3, type LightComponent } from 'playcanvas';
import { useLayoutEffect, useState } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { aimLight, lightIntensity } from '../../engine/scene/scene-look.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';

export interface SunProps {
  /** Unit vector from the ground toward the sun. */
  readonly direction: readonly [number, number, number];
  readonly color: string;
  /** three's light intensity; `lightIntensity` turns it into PlayCanvas's (ADR 0010). */
  readonly intensity: number;
}

/** How far from the camera the shadows are centered at most, in meters. */
const SHADOW_FOCUS_METERS = 60;

/**
 * three's shadow bias of -0.0004 over its 400 m deep shadow camera was about 0.16 m along the
 * light. A directional PlayCanvas light compares depths about `shadowBias` meters closer (the
 * component scales it by 0.01, the shader by 100 over the depth range), so 0.16 keeps that
 * distance; PlayCanvas adds a slope scaled polygon offset of its own. The normal offset is in
 * meters in both engines.
 */
const SHADOW_BIAS = 0.16;
const NORMAL_OFFSET_BIAS = 0.04;

// Scratch values of the frame loop: one sun exists, and nothing here allocates per frame.
const VIEW = new Vec3();
const CAMERA = new Vec3();
const FOCUS = new Vec3();
const BOUNDS = new BoundingBox();

/**
 * The half side of a cube around the focus whose shadow, seen from the sun, spans exactly
 * `reach` meters to each side: PlayCanvas fits the shadow map to the projection of the bounds
 * onto the light's right and up axes, three's shadow camera was `reach` to each side.
 */
export function shadowCubeHalf(light: Entity, reach: number): number {
  const right = light.right;
  // The shadow camera looks down the light's -Y, so its up axis is the light's Z.
  const up = light.forward;
  const spread = Math.max(
    Math.abs(right.x) + Math.abs(right.y) + Math.abs(right.z),
    Math.abs(up.x) + Math.abs(up.y) + Math.abs(up.z),
  );
  return reach / spread;
}

/**
 * The one sun of the world (ADR 0003): a directional light whose shadow map has the size of the
 * quality preset (2048 on high, 1024 on medium, none on low) and covers only the area the
 * camera looks at, `shadowReach` meters to each side of it (the light's `shadowBounds`). The
 * covered area follows that point in steps of one shadow texel, so shadows do not shimmer while
 * the camera moves.
 */
export function Sun({ direction, color, intensity }: SunProps) {
  const { app } = useEngine();
  const parent = useParent();
  const [light, setLight] = useState<LightComponent | undefined>(undefined);
  const quality = useWorldStore((state) => state.quality);
  const { shadowMapSize, shadowReach } = QUALITY_PRESETS[quality];

  useLayoutEffect(() => {
    const entity = new Entity('sun', app);
    const component = entity.addComponent('light', {
      type: 'directional',
      castShadows: false,
      shadowType: SHADOW_PCF3_32F,
      shadowBias: SHADOW_BIAS,
      normalOffsetBias: NORMAL_OFFSET_BIAS,
    });
    parent.addChild(entity);
    setLight(component ?? undefined);
    return () => {
      setLight(undefined);
      entity.destroy();
    };
  }, [app, parent]);

  useLayoutEffect(() => {
    if (light === undefined) return;
    light.color = new Color().fromString(color);
    light.intensity = lightIntensity(intensity);
    // The light travels from the sun toward the ground.
    aimLight(light.entity, -direction[0], -direction[1], -direction[2]);
  }, [light, color, intensity, direction]);

  useLayoutEffect(() => {
    if (light === undefined) return;
    light.castShadows = shadowMapSize > 0;
    if (shadowMapSize === 0) {
      light.shadowBounds = null;
      return;
    }
    // A new size makes PlayCanvas create a new shadow map.
    light.shadowResolution = shadowMapSize;
  }, [light, shadowMapSize]);

  useFrame(({ camera }) => {
    if (light === undefined || shadowMapSize === 0) return;
    // The point on the ground the camera looks at, no farther than the shadow focus distance.
    VIEW.copy(camera.forward);
    CAMERA.copy(camera.getPosition());
    const reach =
      VIEW.y < -0.05 ? Math.min(-CAMERA.y / VIEW.y, SHADOW_FOCUS_METERS) : SHADOW_FOCUS_METERS;
    FOCUS.copy(CAMERA).add(VIEW.mulScalar(reach));
    const texel = (2 * shadowReach) / shadowMapSize;
    FOCUS.set(Math.round(FOCUS.x / texel) * texel, 0, Math.round(FOCUS.z / texel) * texel);
    const half = shadowCubeHalf(light.entity, shadowReach);
    BOUNDS.center.copy(FOCUS);
    BOUNDS.halfExtents.set(half, half, half);
    // The bounds are copied: set them again to move them.
    light.shadowBounds = BOUNDS;
  });

  return null;
}
