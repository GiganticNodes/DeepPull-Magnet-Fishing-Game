import { SHADERLANGUAGE_GLSL, type GraphicsDevice, type Material } from 'playcanvas';

import { LOD_CAMERA, distanceChunk } from '../instancing.ts';

/**
 * The near side of the crossfade to the impostors: a band material of the scatter field
 * (`createBandMaterial` in `../instancing.ts`) whose copies also fade out over the crossfade,
 * through the same screen door the impostors fade in with (`impostor-material.ts`), so between
 * the two every pixel is drawn by exactly one of them and nothing pops or leaves a gap. The fade
 * is per copy, from its distance on the ground (`impostorFade` in `impostor-views.ts`), and the
 * door is the pipeline's alpha test: tree materials are cutouts (glTF `MASK`), so the test runs
 * in every pass, the shadow pass included. The caller destroys the material.
 */

const UNIFORMS = /* glsl */ `
uniform vec2 uLodCamera;
uniform vec2 uBand;
uniform vec2 uFadeOut;
varying float vLodFade;
`;

// Outside the band a copy collapses to a point; inside, its fade goes to the fragment shader.
const TEST = /* glsl */ `
vLodFade = 0.0;
#ifdef INSTANCING
  float bandDistance = distance(instance_line4.xz, uLodCamera);
  localPos *= step(uBand.x, bandDistance) * (1.0 - step(uBand.y, bandDistance));
  vLodFade = clamp((bandDistance - uFadeOut.x) / max(uFadeOut.y, 1e-3), 0.0, 1.0);
#endif
`;

/** `alphaTestPS` with the screen door: the pixels the impostors draw at this fade are left. */
export const FADE_ALPHA_TEST_PS = /* glsl */ `
uniform float alpha_ref;
varying float vLodFade;
void alphaTest(float a) {
  if (a < alpha_ref) discard;
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (noise < vLodFade) discard;
}
`;

/** Farther than any distance in the world: the end of an endless band. */
const ENDLESS_METERS = 1e9;

/**
 * A copy of `base` that draws the instances from `from` up to `to` meters from the camera on the
 * ground and fades them out from `fadeFrom` over `fadeWidth` meters. `base` must be a cutout
 * (alpha test above 0): the fade rides on its test.
 */
export function createFadeBandMaterial(
  device: GraphicsDevice,
  base: Material,
  from: number,
  to: number,
  fadeFrom: number,
  fadeWidth: number,
): Material {
  const material = base.clone();
  const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
  chunks.set('transformCoreVS', distanceChunk(device, UNIFORMS, TEST));
  chunks.set('alphaTestPS', FADE_ALPHA_TEST_PS);
  material.shaderChunksVersion = '2.8';
  material.setParameter('uLodCamera', LOD_CAMERA);
  material.setParameter('uBand', new Float32Array([from, Math.min(to, ENDLESS_METERS)]));
  material.setParameter('uFadeOut', new Float32Array([fadeFrom, fadeWidth]));
  material.update();
  return material;
}
