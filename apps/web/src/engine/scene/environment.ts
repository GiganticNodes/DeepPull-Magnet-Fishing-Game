import {
  EnvLighting,
  type AppBase,
  FloatPacking,
  PIXELFORMAT_RGBA16F,
  Texture,
  type GraphicsDevice,
} from 'playcanvas';
import { useLayoutEffect, useMemo } from 'react';

import { useEngine } from '../host/engine-context.ts';
import {
  EnvironmentRadiance,
  cubeTexelDirection,
  type EnvironmentSpec,
} from './environment-radiance.ts';

/**
 * The environment lighting of the scene (drei's `Environment` with `Lightformer`s and three's
 * hemisphere light, ADR 0003): a small HDR cube map filled on the CPU from `EnvironmentSpec`,
 * prefiltered by PlayCanvas into the environment atlas that lights every standard material
 * (ambient and reflections). No HDR file is downloaded. The host disables the skybox layer, so
 * the atlas never shows as a background.
 */

/**
 * The environment atlas side for a cube face side: small cubes need no large atlas. Never below
 * 256: PlayCanvas keeps the diffuse (ambient) part of the atlas in a 64 by 32 texel region at
 * 512 and scales it with the atlas, and at 128 that region was 16 by 8 texels, too coarse for the
 * light from above (the low preset's 32 texel cube lit the ground about 15 percent too dark).
 */
export function atlasSize(resolution: number): number {
  return Math.min(512, Math.max(256, resolution * 4));
}

/** Builds the atlas of an environment on `device`. The caller owns and destroys it. */
export function createEnvironmentAtlas(device: GraphicsDevice, spec: EnvironmentSpec): Texture {
  const size = Math.max(4, Math.round(spec.resolution));
  const radiance = new EnvironmentRadiance(spec);
  const texel = new Float32Array(3);
  const faces: Uint16Array[] = [];
  for (let face = 0; face < 6; face += 1) {
    const pixels = new Uint16Array(size * size * 4);
    for (let row = 0; row < size; row += 1) {
      const v = ((row + 0.5) / size) * 2 - 1;
      for (let column = 0; column < size; column += 1) {
        const u = ((column + 0.5) / size) * 2 - 1;
        const [x, y, z] = cubeTexelDirection(face, u, v);
        radiance.sample(x, y, z, texel);
        const offset = (row * size + column) * 4;
        pixels[offset] = FloatPacking.float2Half(texel[0] ?? 0);
        pixels[offset + 1] = FloatPacking.float2Half(texel[1] ?? 0);
        pixels[offset + 2] = FloatPacking.float2Half(texel[2] ?? 0);
        pixels[offset + 3] = FloatPacking.float2Half(1);
      }
    }
    faces.push(pixels);
  }
  const cube = new Texture(device, {
    name: 'environment-source',
    cubemap: true,
    width: size,
    height: size,
    format: PIXELFORMAT_RGBA16F,
    mipmaps: false,
    levels: [faces],
  });
  const lighting = EnvLighting.generateLightingSource(cube, { size: Math.max(size, 32) });
  const atlas = EnvLighting.generateAtlas(lighting, { size: atlasSize(size) });
  cube.destroy();
  lighting.destroy();
  return atlas;
}

/**
 * Takes an atlas off the scene and destroys it. Safe after the application is destroyed: then
 * the scene and the device are gone (`app.scene` is null) and the atlas went with the device.
 */
export function releaseEnvironment(app: AppBase, atlas: Texture): void {
  // `AppBase.destroy` sets the scene to null, whatever the type says.
  const scene = app.scene as AppBase['scene'] | null;
  if (scene === null) return;
  if (scene.envAtlas === atlas) scene.envAtlas = null;
  atlas.destroy();
}

/**
 * Lights the scene with an environment while mounted; undefined lights it with nothing. A new
 * atlas is built only when the spec changes by value.
 */
export function useEnvironment(spec: EnvironmentSpec | undefined): void {
  const { app } = useEngine();
  const key = spec === undefined ? '' : JSON.stringify(spec);
  // The spec is read through its key, so an inline object does not rebuild the atlas.
  const stable = useMemo(
    () => (key === '' ? undefined : (JSON.parse(key) as EnvironmentSpec)),
    [key],
  );
  useLayoutEffect(() => {
    if (stable === undefined) return undefined;
    const atlas = createEnvironmentAtlas(app.graphicsDevice, stable);
    app.scene.envAtlas = atlas;
    return () => {
      releaseEnvironment(app, atlas);
    };
  }, [app, stable]);
}
