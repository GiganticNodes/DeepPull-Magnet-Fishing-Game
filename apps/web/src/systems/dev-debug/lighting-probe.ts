import type { AppBase } from 'playcanvas';

import { SKY } from '../../scenes/sky/sky-state.ts';
import { useWorldStore } from '../../state/world-store.ts';

/**
 * The lighting of the frame for the development debug API (`__deepPullDebug.lighting()`): the
 * preset the world renders at, every enabled light with its strength and its distance from the
 * camera, the clustered lighting settings, whether an environment lights the scene, and the
 * sky's light levels. Public presentation state only.
 */

export interface LightingReport {
  readonly quality: string;
  readonly clustered: boolean;
  readonly cells: readonly [number, number, number];
  readonly maxLightsPerCell: number;
  readonly maxLights: number;
  readonly environment: boolean;
  readonly lights: readonly {
    readonly name: string;
    readonly type: string;
    readonly intensity: number;
    readonly range: number;
    readonly distance: number;
  }[];
  readonly sky: {
    readonly hour: number;
    readonly overcast: number;
    readonly rain: number;
    readonly light: number;
    readonly hemisphere: number;
    readonly hemisphereSky: readonly number[];
    readonly lampGlow: number;
  };
}

const round = (value: number, digits = 2): number => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

/** Reads the lighting of `app` now. */
export function lightingReport(app: AppBase): LightingReport {
  const scene = app.scene;
  const camera = app.root.findComponents('camera').find((component) => component.enabled);
  const eye = camera?.entity.getPosition();
  const lights = app.root
    .findComponents('light')
    .filter((light) => light.enabled && light.entity.enabled && light.entity.parent !== null)
    .map((light) => {
      const at = light.entity.getPosition();
      return {
        name: light.entity.name,
        type: light.type,
        intensity: round(light.intensity),
        range: round(light.range, 1),
        distance: eye === undefined ? -1 : round(at.distance(eye), 1),
      };
    });
  const { cells } = scene.lighting;
  return {
    quality: useWorldStore.getState().quality,
    clustered: scene.clusteredLightingEnabled,
    cells: [cells.x, cells.y, cells.z],
    maxLightsPerCell: scene.lighting.maxLightsPerCell,
    maxLights: scene.lighting.maxLights,
    environment: scene.envAtlas !== null,
    lights,
    sky: {
      hour: round(SKY.hour),
      overcast: round(SKY.overcast),
      rain: round(SKY.rain),
      light: round(SKY.lightIntensity, 3),
      hemisphere: round(SKY.hemisphereIntensity, 3),
      hemisphereSky: SKY.hemisphereSky.map((channel) => round(channel, 3)),
      lampGlow: round(SKY.lampGlow),
    },
  };
}
