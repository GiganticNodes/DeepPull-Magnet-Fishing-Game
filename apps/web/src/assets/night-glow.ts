import {
  SHADERLANGUAGE_GLSL,
  ShaderChunks,
  StandardMaterial,
  type ContainerResource,
  type GraphicsDevice,
} from 'playcanvas';

/**
 * Night lights of the models (lit windows, porch lamps, lanterns, canopy lights).
 *
 * A model's emissive texture is a night light: the Town building scripts bake one per building
 * (`town_lane.install_window_lights`: warm windows, one brightness per window, some rooms dark,
 * the lamps fully), exported as the glTF emissive texture with factor 1. No other shipped model
 * has an emissive texture. Left alone it would glow by day as well, so every such material reads
 * one global uniform, the night's share of the light, through its emission chunk: the street
 * lamps' glow times the window strength, set once a frame (`setNightGlow`, from the far
 * buildings' window glow, which drives the impostors' baked windows by the same number). The
 * uniform lives in the device scope, not on a material, so every copy a renderer makes later
 * (level batches, fades, blend passes; a copy keeps the shader chunks) follows it too.
 */

/** The global uniform the night lights read: 0 by day, the window strength at full night. */
export const NIGHT_GLOW_UNIFORM = 'uNightGlow';

/** The place in PlayCanvas's emission chunk where the light is complete. */
const EMISSION_FUNCTION = 'void getEmission()';

/**
 * PlayCanvas's `emissivePS` with the night's share applied at the end of `getEmission`. Throws
 * when the engine's chunk no longer has that function, so an engine upgrade cannot silently light
 * every window by day.
 */
export function nightGlowChunk(base: string): string {
  const start = base.indexOf(EMISSION_FUNCTION);
  const end = base.lastIndexOf('}');
  if (start < 0 || end < start || base.includes(EMISSION_FUNCTION, start + 1)) {
    throw new Error('emissivePS of this PlayCanvas has no single getEmission function.');
  }
  return (
    `uniform float ${NIGHT_GLOW_UNIFORM};\n` +
    base.slice(0, end) +
    `\tdEmission *= ${NIGHT_GLOW_UNIFORM};\n` +
    base.slice(end)
  );
}

/** The night's share last set, given to a device the first time one of its models lights up. */
let glow = 0;

/** True for a material that is a night light: a standard material with an emissive texture. */
export function isNightLight(material: unknown): material is StandardMaterial {
  return material instanceof StandardMaterial && material.emissiveMap !== null;
}

/**
 * Makes the night lights of a loaded model follow the night. Returns how many materials it
 * changed. Each material is changed once, however often the model is used.
 */
export function markNightLights(
  device: GraphicsDevice,
  model: Pick<ContainerResource, 'materials'>,
): number {
  let marked = 0;
  for (const asset of model.materials) {
    const material: unknown = asset.resource;
    if (!isNightLight(material)) continue;
    const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
    if (chunks.get('emissivePS') !== undefined) continue;
    const base = ShaderChunks.get(device, SHADERLANGUAGE_GLSL).get('emissivePS') as
      string | undefined;
    chunks.set('emissivePS', nightGlowChunk(base ?? ''));
    // The chunk API these chunks follow (PlayCanvas 2.8 and later).
    material.shaderChunksVersion = '2.8';
    material.update();
    marked += 1;
  }
  if (marked > 0) device.scope.resolve(NIGHT_GLOW_UNIFORM).setValue(glow);
  return marked;
}

/** Sets the night's share of the night lights (0 by day). Once a frame is enough. */
export function setNightGlow(device: GraphicsDevice, value: number): void {
  glow = Number.isFinite(value) ? Math.max(0, value) : 0;
  device.scope.resolve(NIGHT_GLOW_UNIFORM).setValue(glow);
}
