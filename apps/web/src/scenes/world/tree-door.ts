import { SHADERLANGUAGE_GLSL, type GraphicsDevice, type Material } from 'playcanvas';

import { IMPOSTOR_TIME } from './impostor/impostor-material.ts';
import { distanceChunk } from './instancing.ts';

/**
 * The material of a near tree level (finest or coarser) in the tree batches
 * (`tree-layer.ts`): the asset's own cutout material with the timed screen door of
 * `systems/terrain/tree-tiers.ts`. Each copy carries its dissolve in the spare row of its
 * matrix (`writeTreeDoor`): the start time in line 1, the side in line 2 (1 incoming, -1
 * outgoing, 0 steady). The incoming side keeps the pixels whose noise lies below the progress,
 * the outgoing side the others, with the noise the impostors test too, so a dissolve between a
 * level and the picture, or between two levels, never draws a pixel twice or leaves one out.
 * The door rides on the alpha test, which every pass runs (the shadow pass too), so the shadow
 * dissolves with the tree. The caller destroys the material.
 */

/**
 * The model matrix without the spare row, which carries the door. It stands in for the engine's
 * `transformInstancingVS` inside the core chunk: the chunk itself stays the engine's, because
 * PlayCanvas binds the instance attributes only to a material that keeps it.
 */
const INSTANCING_VS = /* glsl */ `
attribute vec4 instance_line1;
attribute vec4 instance_line2;
attribute vec4 instance_line3;
attribute vec4 instance_line4;
mat4 getModelMatrix() {
  return matrix_model * mat4(
    vec4(instance_line1.xyz, 0.0),
    vec4(instance_line2.xyz, 0.0),
    vec4(instance_line3.xyz, 0.0),
    vec4(instance_line4.xyz, 1.0));
}
`;

const UNIFORMS = /* glsl */ `
uniform vec2 uImpostorTime;
uniform float uTreeFade;
varying vec2 vTreeDoor;
`;

// The progress of the copy's dissolve and its side, for the fragment shader.
const TEST = /* glsl */ `
vTreeDoor = vec2(1.0, 0.0);
#ifdef INSTANCING
  vTreeDoor = vec2(
    clamp((uImpostorTime.x - instance_line1.w) / max(uTreeFade, 1e-3), 0.0, 1.0),
    instance_line2.w);
#endif
`;

/** `alphaTestPS` with the timed door. */
export const TREE_DOOR_ALPHA_TEST_PS = /* glsl */ `
uniform float alpha_ref;
varying vec2 vTreeDoor;
void alphaTest(float a) {
  if (a < alpha_ref) discard;
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (vTreeDoor.y > 0.5 && noise >= vTreeDoor.x) discard;
  if (vTreeDoor.y < -0.5 && noise < vTreeDoor.x) discard;
}
`;

/** Where the engine's core chunk takes in the instancing chunk. */
const INSTANCING_INCLUDE = '#include "transformInstancingVS"';

/**
 * The core vertex chunk of the door: the engine's, with the door's test before the local
 * position returns and the matrix without its spare row. Throws when the engine's chunk no
 * longer has the include, so an engine upgrade cannot silently draw the door into the matrix.
 */
export function treeDoorCoreChunk(device: GraphicsDevice): string {
  const core = distanceChunk(device, UNIFORMS, TEST);
  if (core.split(INSTANCING_INCLUDE).length !== 2) {
    throw new Error('transformCoreVS of this PlayCanvas has no single instancing include.');
  }
  return core.replace(INSTANCING_INCLUDE, INSTANCING_VS);
}

/**
 * A copy of `base` (a cutout: alpha test above 0) whose copies dissolve over `fadeSeconds` as
 * their spare row says.
 */
export function createTreeDoorMaterial(
  device: GraphicsDevice,
  base: Material,
  fadeSeconds: number,
): Material {
  const material = base.clone();
  const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
  chunks.set('transformCoreVS', treeDoorCoreChunk(device));
  chunks.set('alphaTestPS', TREE_DOOR_ALPHA_TEST_PS);
  material.shaderChunksVersion = '2.8';
  // Stored by reference: the frame's time reaches every tree material.
  material.setParameter('uImpostorTime', IMPOSTOR_TIME);
  material.setParameter('uTreeFade', fadeSeconds);
  material.update();
  return material;
}

/** Floats per copy in an instance buffer: one 4x4 matrix. */
const FLOATS = 16;

/**
 * Writes the door of copy `index` into the spare row of its matrix in `matrices`
 * (`InstanceBatch.matrices`, `ImpostorBatch` writes its own): the dissolve's start time and side.
 */
export function writeTreeDoor(
  matrices: Float32Array,
  index: number,
  start: number,
  side: number,
): void {
  const offset = index * FLOATS;
  matrices[offset + 3] = start;
  matrices[offset + 7] = side;
}
