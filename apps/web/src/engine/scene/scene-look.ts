import { FOG_LINEAR, FOG_NONE, Quat, Vec3, type GraphNode } from 'playcanvas';
import { useLayoutEffect } from 'react';

import { useEngine } from '../host/engine-context.ts';

/**
 * The scene wide look of three's scene graph (ADR 0003, ADR 0010): background and fog. Lights
 * are `@playcanvas/react`'s `Light` component on an entity; see `aimLight` for their direction.
 */

/** three's `<color attach="background">`: the color behind everything, `#rrggbb`. */
export function useClearColor(color: string): void {
  const engine = useEngine();
  useLayoutEffect(() => {
    engine.setClearColor(color);
  }, [engine, color]);
}

export interface LinearFog {
  /** `#rrggbb`, in sRGB like three's fog color. */
  readonly color: string;
  readonly near: number;
  readonly far: number;
}

/** three's `<fog attach="fog" args={[color, near, far]}>`; undefined turns fog off. */
export function useFog(fog: LinearFog | undefined): void {
  const { app } = useEngine();
  const color = fog?.color;
  const near = fog?.near;
  const far = fog?.far;
  useLayoutEffect(() => {
    const params = app.scene.fog;
    if (color === undefined || near === undefined || far === undefined) {
      params.type = FOG_NONE;
      return undefined;
    }
    params.type = FOG_LINEAR;
    params.color.fromString(color);
    params.start = near;
    params.end = far;
    return () => {
      params.type = FOG_NONE;
    };
  }, [app, color, near, far]);
}

const DOWN = new Vec3(0, -1, 0);
const TRAVEL = new Vec3();
const AIM = new Quat();

/**
 * Turns a light entity so its light travels along `(x, y, z)`. PlayCanvas directional and spot
 * lights shine down their entity's -Y axis; a three `DirectionalLight` shone from its position
 * toward its target instead, so ported code passes `target - position` here (for a sun, minus
 * the direction toward the sun).
 */
export function aimLight(light: GraphNode, x: number, y: number, z: number): void {
  TRAVEL.set(x, y, z).normalize();
  AIM.setFromDirections(DOWN, TRAVEL);
  light.setRotation(AIM);
}

/**
 * The PlayCanvas light intensity of a three punctual light (`DirectionalLight`, `PointLight`,
 * `SpotLight`) of `intensity`. three's lights include the 1/pi of the Lambert term and PlayCanvas's
 * do not, so the light is `intensity / pi`. PlayCanvas also raises an intensity below 1 to the
 * power 2.2 before it scales the linear color (`Light._updateLinearColor`), so such a value is
 * handed over as its 2.2th root: the linear light is then exactly three's.
 */
export function lightIntensity(intensity: number): number {
  const linear = intensity / Math.PI;
  return linear >= 1 ? linear : linear ** (1 / 2.2);
}
