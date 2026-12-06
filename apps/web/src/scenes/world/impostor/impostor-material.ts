import {
  CULLFACE_NONE,
  PIXELFORMAT_RGBA8,
  SHADERLANGUAGE_GLSL,
  SPECOCC_AO,
  StandardMaterial,
  Texture,
  type GraphicsDevice,
} from 'playcanvas';

import type { LoadedImpostor } from '../../../assets/impostors.ts';
import { LOD_CAMERA } from '../instancing.ts';

/**
 * The material of the far tree and building impostors (`impostor-batch.ts`): PlayCanvas's lit standard
 * material, so the pictures take the scene's sun, sky light, fog (`engine/scene/three-fog.ts`),
 * tone mapping, and the light conventions of the engine like every other surface, with these
 * chunks swapped in:
 *
 * - `transformCoreVS` turns each copy's quad toward the camera through the center of the
 *   model's bounding sphere, picks the four atlas views around the camera's direction
 *   (`impostor-views.ts` holds the same math, tested), leans the top of the crown with a faint
 *   breeze, and fades the copy in over its fade band (the spare row of its matrix).
 * - `opacityPS` blends the four views by their shares and their coverage, keeps the pixels of
 *   the crossfade's screen door (the near levels keep the others, `fade-band.ts`), and leaves
 *   the albedo, the normal (baked in the model's frame, turned with the copy), and the occlusion
 *   for `diffusePS`, `normalMapPS`, and `aoPS`.
 *
 * The cutout is an alpha test, never a blend: the material draws in the opaque pass in one
 * draw call per kind. It casts no shadow. One material per kind; the caller destroys it.
 */

/** How far the top of a crown leans in the breeze, as a share of the sphere's radius. */
export const IMPOSTOR_SWAY_SHARE = 0.008;

/**
 * Time in seconds for the breeze (x; y unused), shared by every impostor material by reference.
 * A vector: PlayCanvas compares vector uniforms by value, so the shared array uploads each frame.
 */
export const IMPOSTOR_TIME = new Float32Array(2);

/** Moves the breeze of every impostor. Call once per frame. */
export function setImpostorTime(seconds: number): void {
  IMPOSTOR_TIME[0] = seconds;
}

/**
 * How strongly the baked light of the impostors with an emissive atlas shows (x; y unused):
 * their windows at night, shared by reference like `IMPOSTOR_TIME`. 0 by day.
 */
export const IMPOSTOR_GLOW = new Float32Array(2);

/** Lights the baked windows of every impostor that has them. */
export function setImpostorGlow(intensity: number): void {
  IMPOSTOR_GLOW[0] = intensity;
}

const TRANSFORM_VS = /* glsl */ `
attribute vec4 vertex_position;
uniform mat4 matrix_viewProjection;
uniform mat4 matrix_model;
uniform vec3 view_position;
uniform vec2 uLodCamera;
uniform vec4 uImpostorSphere;
uniform vec4 uImpostorGrid;
uniform vec2 uImpostorTime;
uniform float uImpostorEdge;
varying vec4 vImpUvA;
varying vec4 vImpUvB;
varying vec4 vImpCellA;
varying vec4 vImpCellB;
varying vec4 vImpWeights;
varying vec3 vImpMisc;
#ifdef INSTANCING
attribute vec4 instance_line1;
attribute vec4 instance_line2;
attribute vec4 instance_line3;
attribute vec4 instance_line4;
mat4 getModelMatrix() {
  // The spare row carries the fade and the sway phase: the matrix itself is affine.
  return matrix_model * mat4(
    vec4(instance_line1.xyz, 0.0),
    vec4(instance_line2.xyz, 0.0),
    vec4(instance_line3.xyz, 0.0),
    vec4(instance_line4.xyz, 1.0));
}
#else
mat4 getModelMatrix() {
  return matrix_model;
}
#endif
// A blend weight across a step, narrowed to its middle (narrowBlend in impostor-views.ts).
float impostorNarrow(float weight) {
  return uImpostorEdge > 0.0 ? clamp((weight - uImpostorEdge) / (1.0 - 2.0 * uImpostorEdge), 0.0, 1.0) : weight;
}
vec2 impostorViewUv(vec3 offset, vec3 toward, float column, float row, float radius) {
  float theta = 6.28318530718 * column / uImpostorGrid.x;
  float phi = row * uImpostorGrid.z;
  vec3 viewToward = vec3(sin(theta) * cos(phi), sin(phi), cos(theta) * cos(phi));
  vec3 viewRight = vec3(cos(theta), 0.0, -sin(theta));
  vec3 viewUp = vec3(-sin(theta) * sin(phi), cos(phi), -cos(theta) * sin(phi));
  float along = dot(offset, viewToward) / max(1e-4, dot(toward, viewToward));
  vec3 onPlane = offset - toward * along;
  return vec2(0.5 + 0.5 * dot(onPlane, viewRight) / radius, 0.5 - 0.5 * dot(onPlane, viewUp) / radius);
}
vec3 getLocalPosition(vec3 vertexPosition) {
  vImpUvA = vec4(0.0);
  vImpUvB = vec4(0.0);
  vImpCellA = vec4(0.0);
  vImpCellB = vec4(0.0);
  vImpWeights = vec4(1.0, 0.0, 0.0, 0.0);
  vImpMisc = vec3(1.0, 1.0, 0.0);
  #ifdef INSTANCING
    mat4 model = getModelMatrix();
    vec3 axisX = model[0].xyz;
    float scale2 = max(dot(axisX, axisX), 1e-6);
    vec3 relative = view_position - model[3].xyz;
    vec3 camera = vec3(dot(relative, axisX), dot(relative, model[1].xyz), dot(relative, model[2].xyz)) / scale2;
    vec3 center = uImpostorSphere.xyz;
    float radius = uImpostorSphere.w;
    vec3 toward = normalize(camera - center);
    float flatLength = length(toward.xz);
    vec3 right = flatLength < 1e-5 ? vec3(1.0, 0.0, 0.0) : vec3(toward.z, 0.0, -toward.x) / flatLength;
    vec3 up = cross(toward, right);
    vec3 offset = (right * vertexPosition.x + up * vertexPosition.y) * radius;
    float columns = uImpostorGrid.x;
    float rows = uImpostorGrid.y;
    float column = fract(atan(toward.x, toward.z) / 6.28318530718) * columns;
    float a0 = mod(floor(column), columns);
    float a1 = mod(a0 + 1.0, columns);
    float wa = impostorNarrow(fract(column));
    float top = (rows - 1.0) * uImpostorGrid.z;
    float phi = clamp(asin(clamp(toward.y, -1.0, 1.0)), 0.0, top);
    float row = uImpostorGrid.z > 0.0 ? phi / uImpostorGrid.z : 0.0;
    float e0 = min(rows - 1.0, floor(row));
    float e1 = min(rows - 1.0, e0 + 1.0);
    float we = impostorNarrow(clamp(row - e0, 0.0, 1.0));
    vImpUvA = vec4(impostorViewUv(offset, toward, a0, e0, radius), impostorViewUv(offset, toward, a1, e0, radius));
    vImpUvB = vec4(impostorViewUv(offset, toward, a0, e1, radius), impostorViewUv(offset, toward, a1, e1, radius));
    vImpCellA = vec4(a0, e0, a1, e0);
    vImpCellB = vec4(a0, e1, a1, e1);
    vImpWeights = vec4((1.0 - wa) * (1.0 - we), wa * (1.0 - we), (1.0 - wa) * we, wa * we);
    float distanceOnGround = distance(model[3].xz, uLodCamera);
    float fade = clamp((distanceOnGround - instance_line1.w) / max(abs(instance_line2.w), 1e-3), 0.0, 1.0);
    // A negative width grows the copy in at full door instead (impostorReveal).
    float grows = 1.0 - step(0.0, instance_line2.w);
    float scale = sqrt(scale2);
    vImpMisc = vec3(mix(fade, 1.0, grows), axisX.x / scale, -axisX.z / scale);
    // A faint breeze: the top of the crown leans, the trunk base stays.
    float lift = clamp(vertexPosition.y * 0.5 + 0.5, 0.0, 1.0);
    offset += right * (uImpostorGrid.w * radius * lift * lift * sin(uImpostorTime.x * 1.3 + instance_line3.w));
    // Before its fade begins a copy collapses to a point and draws nothing; a growing one
    // scales about its trunk base, the origin of the model.
    return (center + offset) * step(1e-4, fade) * mix(1.0, fade, grows);
  #else
    return vertexPosition;
  #endif
}
`;

/** The fade of a copy by its distance in `TRANSFORM_VS`, replaced by `TIMED_FADE`. */
const DISTANCE_FADE = /* glsl */ `    float distanceOnGround = distance(model[3].xz, uLodCamera);
    float fade = clamp((distanceOnGround - instance_line1.w) / max(abs(instance_line2.w), 1e-3), 0.0, 1.0);
    // A negative width grows the copy in at full door instead (impostorReveal).
    float grows = 1.0 - step(0.0, instance_line2.w);`;

/**
 * The near trees' timed dissolve (`systems/terrain/tree-tiers.ts`): the spare row carries the
 * dissolve's start time (line 1) and side (line 2: 1 incoming, -1 outgoing, 0 steady), the door
 * the progress since the start, an outgoing side as -1 - progress (`opacityPS` keeps the pixels
 * the incoming side leaves), and nothing grows.
 */
const TIMED_FADE = /* glsl */ `    float doorProgress = clamp((uImpostorTime.x - instance_line1.w) / max(uImpostorFade, 1e-3), 0.0, 1.0);
    float fade = instance_line2.w > 0.5 ? doorProgress : (instance_line2.w < -0.5 ? -1.0 - doorProgress : 1.0);
    float grows = 0.0;`;

const DISTANCE_RETURN = 'return (center + offset) * step(1e-4, fade) * mix(1.0, fade, grows);';
const TIMED_RETURN = 'return (center + offset) * step(1e-4, abs(fade));';

function replaceOnce(source: string, from: string, to: string): string {
  if (source.split(from).length !== 2) throw new Error('The impostor chunk changed shape.');
  return source.replace(from, to);
}

/** `TRANSFORM_VS` with the timed dissolve of the near trees instead of the distance fade. */
const TIMED_TRANSFORM_VS = replaceOnce(
  replaceOnce(replaceOnce(TRANSFORM_VS, DISTANCE_FADE, TIMED_FADE), DISTANCE_RETURN, TIMED_RETURN),
  'uniform float uImpostorEdge;',
  'uniform float uImpostorEdge;\nuniform float uImpostorFade;',
);

/**
 * The blend of the four views, with the light of the emissive atlas blended alongside when the
 * impostor has one (`emissive`).
 */
function opacityChunk(emissive: boolean): string {
  const glowUniform = emissive
    ? 'uniform sampler2D uImpostorEmissive;\nvec4 impostorGlow;\nvec3 impostorEmission;'
    : '';
  const glowSample = emissive
    ? 'impostorGlow += vec4(texture2D(uImpostorEmissive, at).rgb * share, share);'
    : '';
  const glowReset = emissive ? 'impostorGlow = vec4(0.0);' : '';
  const glowResolve = emissive
    ? 'impostorEmission = impostorGlow.rgb / max(impostorGlow.a, 1e-4);'
    : '';
  return OPACITY_PS.replace('// GLOW_UNIFORM', glowUniform)
    .replace('// GLOW_SAMPLE', glowSample)
    .replace('// GLOW_RESET', glowReset)
    .replace('// GLOW_RESOLVE', glowResolve);
}

const OPACITY_PS = /* glsl */ `
// GLOW_UNIFORM
uniform sampler2D uImpostorAlbedo;
uniform sampler2D uImpostorNormal;
uniform vec4 uImpostorAtlas;
varying vec4 vImpUvA;
varying vec4 vImpUvB;
varying vec4 vImpCellA;
varying vec4 vImpCellB;
varying vec4 vImpWeights;
varying vec3 vImpMisc;
vec3 impostorAlbedo;
vec3 impostorNormal;
float impostorOcclusion;
vec4 impostorColor;
vec4 impostorDirection;
float impostorAlpha;
void impostorSample(vec2 uv, vec2 cell, float weight) {
  vec2 inside = clamp(uv, vec2(uImpostorAtlas.z), vec2(1.0 - uImpostorAtlas.z));
  vec2 at = (cell + inside) / uImpostorAtlas.xy;
  vec4 albedo = texture2D(uImpostorAlbedo, at);
  vec4 normal = texture2D(uImpostorNormal, at);
  float share = weight * albedo.a;
  impostorColor += vec4(albedo.rgb * share, share);
  impostorDirection += vec4(normal.rgb * 2.0 - 1.0, normal.a) * share;
  impostorAlpha += albedo.a * weight;
  // GLOW_SAMPLE
}
void getOpacity() {
  impostorColor = vec4(0.0);
  impostorDirection = vec4(0.0);
  impostorAlpha = 0.0;
  // GLOW_RESET
  impostorSample(vImpUvA.xy, vImpCellA.xy, vImpWeights.x);
  impostorSample(vImpUvA.zw, vImpCellA.zw, vImpWeights.y);
  impostorSample(vImpUvB.xy, vImpCellB.xy, vImpWeights.z);
  impostorSample(vImpUvB.zw, vImpCellB.zw, vImpWeights.w);
  // The crossfade's screen door: the near levels draw the pixels this one leaves. The outgoing
  // side of a timed tree dissolve carries -1 - progress and keeps the others (TIMED_FADE).
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (vImpMisc.x >= 0.0 ? noise >= vImpMisc.x : noise < -1.0 - vImpMisc.x) discard;
  float total = max(impostorColor.a, 1e-4);
  // GLOW_RESOLVE
  impostorAlbedo = impostorColor.rgb / total;
  vec3 local = impostorDirection.xyz / total;
  impostorOcclusion = clamp(impostorDirection.w / total, 0.0, 1.0);
  vec3 world = vec3(
    vImpMisc.y * local.x + vImpMisc.z * local.z,
    local.y,
    -vImpMisc.z * local.x + vImpMisc.y * local.z);
  impostorNormal = length(world) > 1e-4 ? normalize(world) : vec3(0.0, 1.0, 0.0);
  dAlpha = impostorAlpha;
}
`;

const DIFFUSE_PS = /* glsl */ `
void getAlbedo() {
  dAlbedo = impostorAlbedo;
}
`;

const NORMAL_PS = /* glsl */ `
void getNormal() {
  dNormalW = impostorNormal;
}
`;

const AO_PS = /* glsl */ `
void getAO() {
  dAo = impostorOcclusion;
}
`;

/** The baked light, scaled by the night's glow (`IMPOSTOR_GLOW`). */
const EMISSIVE_PS = /* glsl */ `
uniform vec2 uImpostorGlow;
void getEmission() {
  dEmission = impostorEmission * uImpostorGlow.x;
}
`;

/** The shader chunks the material swaps, for tests. */
export const IMPOSTOR_CHUNKS: Readonly<Record<string, string>> = {
  transformCoreVS: TRANSFORM_VS,
  opacityPS: opacityChunk(false),
  diffusePS: DIFFUSE_PS,
  normalMapPS: NORMAL_PS,
  aoPS: AO_PS,
};

/** The chunks of an impostor with an emissive atlas: its light joins the blend. */
export const IMPOSTOR_EMISSIVE_CHUNKS: Readonly<Record<string, string>> = {
  ...IMPOSTOR_CHUNKS,
  opacityPS: opacityChunk(true),
  emissivePS: EMISSIVE_PS,
};

/** The vertex chunk of the near trees' timed dissolve (`ImpostorMaterialOptions.timedFade`). */
export const IMPOSTOR_TIMED_TRANSFORM_VS = TIMED_TRANSFORM_VS;

export interface ImpostorMaterialOptions {
  /** How far the top leans in the breeze, as a share of the radius; buildings stand still (0). */
  readonly sway?: number;
  /** The share of each view step shown by the nearest view alone (`ViewGrid.edge`); trees 0. */
  readonly viewEdge?: number;
  /**
   * Seconds of the near trees' timed dissolve (`TIMED_FADE`): the copies carry their dissolve in
   * the spare row instead of a distance band. Absent for the far trees and the buildings.
   */
  readonly timedFade?: number;
}

/** A white texel per device: its presence turns on the material's occlusion path. */
const WHITE = new WeakMap<GraphicsDevice, Texture>();

function whiteTexture(device: GraphicsDevice): Texture {
  let texture = WHITE.get(device);
  if (texture === undefined) {
    texture = new Texture(device, {
      name: 'impostor-white',
      width: 1,
      height: 1,
      format: PIXELFORMAT_RGBA8,
      mipmaps: false,
      levels: [new Uint8Array([255, 255, 255, 255])],
    });
    WHITE.set(device, texture);
  }
  return texture;
}

/** The material of one kind's impostors. */
export function createImpostorMaterial(
  device: GraphicsDevice,
  impostor: LoadedImpostor,
  options: ImpostorMaterialOptions = {},
): StandardMaterial {
  const { data } = impostor;
  const material = new StandardMaterial();
  material.name = `impostor-${data.slot}`;
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = 1 - data.roughness;
  // As the glTF models' materials: the occlusion dims the sky's reflection too, else the pictures
  // stand brighter and flatter than their models (bug 52).
  material.occludeSpecular = SPECOCC_AO;
  // The models shade their inner crown with their own shadows, which a picture never receives:
  // the baked occlusion dims the sun on it too, else the pictures stood about 11 % brighter.
  material.occludeDirect = true;
  material.alphaTest = data.alphaCutoff;
  material.cull = CULLFACE_NONE;
  // Turns on the occlusion chunk, which reads the baked occlusion instead of this texel.
  material.aoMap = whiteTexture(device);
  const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
  const lit = impostor.emissive !== undefined;
  for (const [name, code] of Object.entries(lit ? IMPOSTOR_EMISSIVE_CHUNKS : IMPOSTOR_CHUNKS)) {
    chunks.set(name, code);
  }
  if (options.timedFade !== undefined) {
    chunks.set('transformCoreVS', TIMED_TRANSFORM_VS);
    material.setParameter('uImpostorFade', options.timedFade);
  }
  material.shaderChunksVersion = '2.8';
  const rowStep =
    data.elevations.length > 1
      ? (((data.elevations[1] ?? 0) - (data.elevations[0] ?? 0)) * Math.PI) / 180
      : 0;
  material.setParameter(
    'uImpostorSphere',
    new Float32Array([data.center[0], data.center[1], data.center[2], data.radius]),
  );
  material.setParameter(
    'uImpostorGrid',
    new Float32Array([
      data.azimuths,
      data.elevations.length,
      rowStep,
      options.sway ?? IMPOSTOR_SWAY_SHARE,
    ]),
  );
  material.setParameter('uImpostorEdge', options.viewEdge ?? 0);
  // Half a texel of a view in from its edges, so filtering never reads the next view.
  material.setParameter(
    'uImpostorAtlas',
    new Float32Array([data.azimuths, data.elevations.length, 0.5 / data.frame, 0]),
  );
  material.setParameter('uImpostorAlbedo', impostor.albedo);
  material.setParameter('uImpostorNormal', impostor.normal);
  if (impostor.emissive !== undefined) {
    material.setParameter('uImpostorEmissive', impostor.emissive);
    material.setParameter('uImpostorGlow', IMPOSTOR_GLOW);
  }
  // Stored by reference: the frame's camera and time reach every impostor material.
  material.setParameter('uLodCamera', LOD_CAMERA);
  material.setParameter('uImpostorTime', IMPOSTOR_TIME);
  material.update();
  return material;
}
