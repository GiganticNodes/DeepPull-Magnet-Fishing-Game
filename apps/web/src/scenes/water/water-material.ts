import {
  BLEND_NORMAL,
  Color,
  CULLFACE_NONE,
  SHADERLANGUAGE_GLSL,
  StandardMaterial,
  type GraphicsDevice,
} from 'playcanvas';

import type { Quality } from '../../systems/quality.ts';
import { RING_SECONDS, RING_SPEED } from './water-ripples.ts';
import { WATER_TIERS, type WaterTier } from './water-look.ts';
import { waterNormalTexture } from './water-normals.ts';

/**
 * The one water material of the game (bug 35): every lake, pond, river, creek, placeholder lake,
 * and the fishing view draw their water with it (`water-surfaces.ts`; `water-audit.test.ts`
 * keeps it that way). It is PlayCanvas's lit standard material, so the sun or moon lights its
 * glint with the scene's own light, shadows, tone mapping, and fog, with these chunks swapped:
 *
 * - `normalMapPS` builds the surface from the wave texture (`water-normals.ts`) in two or three
 *   layers that drift, or flow along a channel (`uWaterOffsets`, moved by `WaterRig`), plus the
 *   ripple rings of `water-ripples.ts` and procedural rain rings; it also holds the functions the
 *   end chunk calls.
 * - `endPS` composes the water in display light: what lies under the surface (the scene behind
 *   it, bent by the waves and faded into the water's own color by depth, Beer and Lambert, as
 *   `water-look.ts` writes it), the reflection (the sky, the ragged line of the shore's trees or
 *   walls, and on medium and high what the screen shows above the water, by a short ray march),
 *   mixed by Schlick's Fresnel, plus the sun's glint, the foam at the shore and around what
 *   stands in the water, and a soft fade into the shallows. Then three's fog.
 *
 * The scene's color and depth come from the camera (`requestSceneColorMap`,
 * `requestSceneDepthMap`), which `WaterRig` asks for only near water and only on presets whose
 * tier wants them (`WATER_TIERS`); a surface draws with the low tier meanwhile. Blended, drawn
 * first among the blended meshes (`WATER_SORT_DISTANCE`), so the rings and splashes on it draw
 * over it. One material per device and tier; never destroy them.
 */

/** Slots of the ripple uniform: the same on every tier; a tier reads its first `ripples`. */
export const RIPPLE_SLOTS = 24;

/** Blended meshes draw from far to near: the water and its band draw before all others. */
export const WATER_SORT_DISTANCE = 1e9;
export const BAND_SORT_DISTANCE = 1e9 + 1;

function tierHeader(tier: WaterTier): string {
  // PlayCanvas's own preprocessor runs first: it reads `#if NAME` as "is NAME defined" and
  // compares values as strings, so features are switched by defining a name or not, and only
  // loop counts carry numbers.
  const steps = tier.sceneMaps ? tier.reflectionSteps : 0;
  const flags = [
    tier.sceneMaps ? 'WATER_SCENE_MAPS' : undefined,
    steps > 0 ? 'WATER_SSR' : undefined,
    steps > 0 && tier.reflectionRefine > 0 ? 'WATER_SSR_REFINE_ON' : undefined,
    tier.waveLayers > 2 ? 'WATER_SWELL' : undefined,
    tier.rainLayers > 0 ? 'WATER_RAIN' : undefined,
    tier.rainLayers > 1 ? 'WATER_RAIN_TWO' : undefined,
  ].filter((flag) => flag !== undefined);
  return /* glsl */ `
#define WATER_RIPPLES ${tier.ripples}
#define WATER_SSR_STEPS ${Math.max(steps, 1)}
#define WATER_SSR_REFINE ${Math.max(tier.reflectionRefine, 1)}
${flags.map((flag) => `#define ${flag}`).join('\n')}
`;
}

/** Uniforms and helpers both the water and the band read. */
const COMMON_PS = /* glsl */ `
#ifdef WATER_SCENE_MAPS
  #include "screenDepthPS"
  #ifndef LIT_SCENE_COLOR
    uniform sampler2D uSceneColorMap;
  #endif
#endif
#ifndef LIT_TRANSFORMS
  uniform mat4 matrix_viewProjection;
#endif
uniform vec3 uWaterSkyHorizon;
uniform vec3 uWaterSkyZenith;
uniform vec4 uWaterLight;
uniform vec4 uWaterTime;

#ifdef WATER_SCENE_MAPS
vec3 waterGrab(vec2 uv) {
  vec3 color = texture2D(uSceneColorMap, uv).rgb;
  #ifdef SCENE_COLORMAP_GAMMA
    color = decodeGamma(color);
  #endif
  return color;
}
#endif
`;

const WATER_NORMAL_PS = /* glsl */ `
${COMMON_PS}
uniform sampler2D uWaterNormalMap;
uniform vec4 uWaterOffsets;
uniform vec4 uWaterSwell;
uniform vec4 uWaterShape;
uniform vec4 uWaterAxis;
uniform vec3 uWaterDeep;
uniform vec3 uWaterAbsorb;
uniform vec4 uWaterShore;
uniform vec4 uWaterBasin;
uniform vec4 uWaterEdge;
uniform vec4 uWaterRipples[${RIPPLE_SLOTS}];

float waterFoamPattern;
float waterRingFoam;
float waterGlossScale;

float waterHash(vec2 p) {
  p = fract(p * vec2(443.897, 441.423));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}

vec2 waterHash2(vec2 p) {
  return vec2(waterHash(p), waterHash(p + 17.31));
}

// The slope (the normal's x and z over its y) of one layer of the wave texture.
vec2 waterLayer(vec2 uv) {
  vec3 n = texture2D(uWaterNormalMap, uv).xyz * 2.0 - 1.0;
  return n.xy / max(n.z, 0.5);
}

#ifdef WATER_RAIN
// Rings of rain drops in a grid of cells: each cell drops at its own beat, at a new point
// every beat, as long as the rain covers it (uWaterTime.y is the share of cells that drop).
vec2 waterRain(vec2 p, float seed) {
  vec2 slope = vec2(0.0);
  vec2 cell = floor(p);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 c = cell + vec2(float(x), float(y));
      vec2 r = waterHash2(c + seed);
      float beat = 0.9 + 0.7 * r.x;
      float cycle = uWaterTime.x / beat + r.y;
      float drop = floor(cycle);
      if (waterHash(c * 1.37 + drop * 0.71 + seed) > uWaterTime.y) continue;
      float phase = fract(cycle);
      vec2 at = c + 0.15 + 0.7 * waterHash2(c + drop * 3.17 + seed);
      vec2 o = p - at;
      float d = length(o) + 1e-4;
      float radius = phase * 0.55;
      float x0 = d - radius;
      float envelope = exp(-x0 * x0 * 260.0) * (1.0 - phase) * (1.0 - phase);
      slope += (o / d) * envelope * cos(x0 * 70.0) * 0.9;
    }
  }
  return slope;
}
#endif

void getNormal() {
  vec3 p3 = vPositionW;
  vec2 p = p3.xz;
  float dist = length(view_position - p3);
  // Far water calms down: its small waves would only shimmer.
  float detail = 1.0 / (1.0 + dist * 0.02);

  vec2 slope = waterLayer(p * uWaterShape.x + uWaterOffsets.xy) * 0.7;
  slope += waterLayer(p * uWaterShape.y + uWaterOffsets.zw) * mix(0.35, 1.0, detail);
  #ifdef WATER_SWELL
    slope += waterLayer(p * uWaterShape.w + uWaterSwell.xy) * 0.45;
  #endif
  // Seen from afar the small waves blur together: the water there reads as a softer mirror.
  slope *= uWaterShape.z * mix(0.45, 1.0, detail);
  // Where the waves change faster than a pixel can show (far off, at a glance), the surface
  // turns a little rougher and calmer instead of sparkling and breaking into blotches.
  float variation = length(fwidth(slope));
  slope /= 1.0 + variation * 2.0;
  waterGlossScale = 1.0 - clamp(variation * 1.5, 0.0, 0.45);
  waterFoamPattern = texture2D(uWaterNormalMap, p * uWaterShape.y * 1.7 + uWaterOffsets.zw).a;

  // Ripple rings: spreading (strength > 0, age in z) or staying (strength < 0, seed in z).
  waterRingFoam = 0.0;
  if (dist < 80.0) {
    for (int i = 0; i < WATER_RIPPLES; i++) {
      vec4 ring = uWaterRipples[i];
      if (ring.w == 0.0) continue;
      vec2 o = p - ring.xy;
      float d = length(o) + 1e-4;
      if (d > 6.0) continue;
      vec2 dir = o / d;
      if (ring.w > 0.0) {
        float age = ring.z;
        float life = clamp(1.0 - age / ${RING_SECONDS.toFixed(2)}, 0.0, 1.0);
        float radius = age * ${RING_SPEED.toFixed(2)};
        float x0 = d - radius;
        float envelope = exp(-x0 * x0 * 9.0) * life * life / (1.0 + radius * 0.6);
        slope += dir * ring.w * envelope * cos(x0 * 16.0) * 0.32;
        // A fresh splash leaves a little froth where it went in.
        waterRingFoam += ring.w * exp(-d * d * 10.0) * clamp(1.0 - age * 1.4, 0.0, 1.0) * 0.4;
      } else {
        float strength = -ring.w;
        float envelope = exp(-d * 1.8) * smoothstep(0.02, 0.1, d);
        slope += dir * strength * envelope * cos(d * 15.0 - uWaterTime.x * 3.4 + ring.z) * 0.28;
        waterRingFoam += strength * exp(-d * 9.0) * 0.55;
      }
    }
  }

  #ifdef WATER_RAIN
    if (uWaterTime.y > 0.0 && dist < 45.0) {
      float fade = 1.0 - smoothstep(20.0, 45.0, dist);
      vec2 rain = waterRain(p * 2.2, 0.0);
      #ifdef WATER_RAIN_TWO
        rain += waterRain(p * 1.6 + 7.3, 31.7) * 0.8;
      #endif
      slope += rain * uWaterTime.z * fade;
    }
  #endif

  dNormalW = normalize(vec3(slope.x, 1.0, slope.y));
}

float waterFresnel(float cosine, float f0) {
  return f0 + (1.0 - f0) * pow(1.0 - clamp(cosine, 0.0, 1.0), 5.0);
}

// How far along the horizontal direction d the shore is met: a round basin (uWaterAxis.z 0)
// or the banks of a channel along uWaterAxis.xy (1). Mirrors water-look.ts.
float waterShoreDistance(vec2 p, vec2 d) {
  vec2 o = p - uWaterBasin.xy;
  if (uWaterAxis.z < 0.5) {
    float b = dot(o, d);
    float c = dot(o, o) - uWaterBasin.z * uWaterBasin.z;
    float disc = b * b - c;
    return disc < 0.0 ? 0.0 : max(0.0, -b + sqrt(disc));
  }
  vec2 across = vec2(-uWaterAxis.y, uWaterAxis.x);
  float at = dot(o, across);
  float rate = dot(d, across);
  if (abs(rate) < 1e-3) return 1e4;
  return max(0.0, ((rate > 0.0 ? uWaterBasin.z : -uWaterBasin.z) - at) / rate);
}

// The sky and the shore's tree line, as the water mirrors them along R.
vec3 waterMirror(vec3 p, vec3 r) {
  float run = max(length(r.xz), 1e-3);
  float elevation = r.y / run;
  vec3 sky = mix(uWaterSkyHorizon, uWaterSkyZenith, smoothstep(0.0, 1.4, elevation));
  vec2 d = r.xz / run;
  float reach = waterShoreDistance(p.xz, d);
  float top = uWaterShore.w / max(1.0, reach + uWaterBasin.w);
  float a = atan(d.y, d.x) + uWaterBasin.x * 0.013;
  // Crowns rise and fall along the shore.
  float ragged = 0.8 + 0.16 * sin(a * 23.0 + 1.7) * sin(a * 9.0 + 0.4) + 0.08 * sin(a * 61.0 + 2.2);
  top *= ragged;
  float shore = 1.0 - smoothstep(top * 0.8, top * 1.05, elevation);
  vec3 shoreColor = uWaterShore.rgb * uWaterLight.y * mix(0.55, 1.0, smoothstep(0.0, top, elevation));
  return mix(sky, shoreColor, shore);
}

#ifdef WATER_SSR
// What the screen shows along the reflected ray: a march of growing steps against the scene's
// depth; rgb the color, a how sure (faded toward the screen's edges and the march's end).
vec4 waterTrace(vec3 p, vec3 r) {
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float before = 0.0;
  for (int i = 1; i <= WATER_SSR_STEPS; i++) {
    float f = (float(i) - 1.0 + jitter) / float(WATER_SSR_STEPS);
    float t = 0.2 + 90.0 * f * f;
    vec4 clip = matrix_viewProjection * vec4(p + r * t, 1.0);
    if (clip.w <= 0.05) break;
    vec2 uv = getGrabScreenPos(clip);
    if (uv.x <= 0.0 || uv.x >= 1.0 || uv.y <= 0.0 || uv.y >= 1.0) break;
    float behind = clip.w - getLinearScreenDepth(uv);
    if (behind > 0.0 && behind < (t - before) * 1.3 + 0.35) {
      #ifdef WATER_SSR_REFINE_ON
        float lo = before;
        float hi = t;
        for (int j = 0; j < WATER_SSR_REFINE; j++) {
          float mid = 0.5 * (lo + hi);
          vec4 c = matrix_viewProjection * vec4(p + r * mid, 1.0);
          if (c.w - getLinearScreenDepth(getGrabScreenPos(c)) > 0.0) hi = mid; else lo = mid;
        }
        uv = getGrabScreenPos(matrix_viewProjection * vec4(p + r * hi, 1.0));
      #endif
      vec2 edge = smoothstep(vec2(0.0), vec2(0.07), uv) * smoothstep(vec2(0.0), vec2(0.07), 1.0 - uv);
      return vec4(waterGrab(uv), edge.x * edge.y * (1.0 - f * f));
    }
    before = t;
  }
  return vec4(0.0);
}
#endif

// The water in display light (after tone mapping), and how opaque it is.
vec4 waterCompose(vec3 glint) {
  vec3 n = dNormalW;
  vec3 v = dViewDirW;
  vec3 p = vPositionW;
  float cosine = max(dot(n, v), 0.0);
  float fresnel = waterFresnel(cosine, uWaterEdge.w);
  vec3 r = reflect(-v, n);
  r.y = abs(r.y);
  vec3 reflected = waterMirror(p, r);
  vec3 deep = uWaterDeep * uWaterLight.x;
  vec3 under;
  float alpha = 1.0;
  float soft = 1.0;
  float shoreFoam = 0.0;
  #ifdef WATER_SCENE_MAPS
    vec2 uv = gl_FragCoord.xy * screen_size.zw;
    float surface = getLinearDepth(p);
    float scale = length(view_position - p) / max(surface, 1e-3);
    float bed = getLinearScreenDepth(uv);
    // How deep the bed lies under the surface, straight down.
    float depth = max(bed - surface, 0.0) * scale * max(v.y, 0.05);
    vec2 bendUv = uv + n.xz * uWaterEdge.z * clamp(depth * 1.5, 0.0, 1.0) / max(1.0, surface * 0.04);
    float bent = getLinearScreenDepth(bendUv);
    if (bent < surface) {
      bendUv = uv;
      bent = bed;
    }
    float path = max(bent - surface, 0.0) * scale;
    vec3 through = exp(-uWaterAbsorb * path);
    under = waterGrab(bendUv) * through + deep * (1.0 - through);
    soft = smoothstep(0.0, uWaterEdge.x, depth);
    shoreFoam = 1.0 - smoothstep(0.0, uWaterEdge.x * 2.5, depth);
    #ifdef WATER_SSR
      vec4 hit = waterTrace(p + vec3(0.0, 0.03, 0.0), r);
      reflected = mix(reflected, hit.rgb, hit.a);
    #endif
  #else
    under = deep;
    alpha = 0.8 + 0.2 * fresnel;
  #endif
  vec3 color = mix(under, reflected, fresnel) + glint;
  float foam = shoreFoam * uWaterEdge.y + waterRingFoam;
  foam = smoothstep(0.3, 0.8, foam * (0.45 + waterFoamPattern));
  color = mix(color, vec3(0.78, 0.8, 0.77) * uWaterLight.w, foam * 0.75);
  #ifdef WATER_SCENE_MAPS
    color = mix(waterGrab(uv), color, soft);
  #endif
  return vec4(color, alpha);
}
`;

/** The end of the water's lit shader: inlined into the backend's main function. */
const WATER_END_PS = /* glsl */ `
  vec3 waterGlint = toneMap(combineColor(litArgs_albedo, litArgs_sheen_specularity, litArgs_clearcoat_specularity) + litArgs_emission) * uWaterLight.z;
  vec4 waterColor = waterCompose(waterGlint);
  gl_FragColor.rgb = gammaCorrectOutput(waterColor.rgb);
  #if (FOG != NONE)
    gl_FragColor.rgb = mix(gammaCorrectOutput(fog_color) * dBlendModeFogFactor, gl_FragColor.rgb, getFogFactor());
  #endif
  litArgs_opacity = waterColor.a;
`;

const WATER_OPACITY_PS = /* glsl */ `
void getOpacity() {
  dAlpha = 1.0;
}
`;

const WATER_DIFFUSE_PS = /* glsl */ `
void getAlbedo() {
  dAlbedo = vec3(0.0);
}
`;

const WATER_GLOSS_PS = /* glsl */ `
void getGlossiness() {
  dGlossiness = uWaterAxis.w * waterGlossScale;
}
`;

/** The water's chunks on a tier, for the material and the tests. */
export function waterChunks(tier: WaterTier): Readonly<Record<string, string>> {
  return {
    normalMapPS: tierHeader(tier) + WATER_NORMAL_PS,
    endPS: WATER_END_PS,
    opacityPS: WATER_OPACITY_PS,
    diffusePS: WATER_DIFFUSE_PS,
    glossPS: WATER_GLOSS_PS,
  };
}

// The wet band of the shore.

const BAND_NORMAL_PS = /* glsl */ `
${COMMON_PS}
uniform vec4 uWaterBand;
void getNormal() {
  dNormalW = dVertexNormalW;
}
// The ground seen through the band, darkened where it stands just above the water and near.
vec4 bandCompose() {
  vec2 uv = gl_FragCoord.xy * screen_size.zw;
  float surface = getLinearDepth(vPositionW);
  float scene = getLinearScreenDepth(uv);
  vec3 ground = view_position + (vPositionW - view_position) * (scene / max(surface, 1e-3));
  float height = ground.y - uWaterBand.x;
  // The wet line laps up and down a little.
  float lap = 0.03 * sin(uWaterTime.x * 0.9 + ground.x * 0.7 + ground.z * 0.5);
  float wet = (1.0 - smoothstep(uWaterBand.y * 0.35 + lap, uWaterBand.y + lap, height));
  wet *= smoothstep(-0.03, 0.02, height);
  wet *= 1.0 - smoothstep(uWaterBand.z * 0.6, uWaterBand.z, length(ground.xz - vPositionW.xz));
  if (wet < 0.004) discard;
  vec3 color = waterGrab(uv) * mix(1.0, uWaterBand.w, wet);
  // A thin sheen of the sky right at the water's edge.
  color += uWaterSkyHorizon * 0.07 * wet * (1.0 - smoothstep(0.0, 0.07, height));
  return vec4(color, 1.0);
}
`;

const BAND_END_PS = /* glsl */ `
  vec4 bandColor = bandCompose();
  gl_FragColor.rgb = gammaCorrectOutput(bandColor.rgb);
  litArgs_opacity = 1.0;
`;

/** The band's chunks (it needs the scene maps: medium and high only). */
export function bandChunks(): Readonly<Record<string, string>> {
  return {
    normalMapPS: tierHeader(WATER_TIERS.high) + BAND_NORMAL_PS,
    endPS: BAND_END_PS,
    opacityPS: WATER_OPACITY_PS,
    diffusePS: WATER_DIFFUSE_PS,
  };
}

// Uniform values shared by every water material of a device.

/** What the rig writes once per frame for every surface of a device. */
export interface WaterGlobals {
  /** Seconds (wrapped), rain coverage, rain ring strength, unused. */
  readonly time: Float32Array;
  readonly horizon: Float32Array;
  readonly zenith: Float32Array;
  /** Body light, shore light, glint gain, foam light. */
  readonly light: Float32Array;
  /** `RIPPLE_SLOTS` rings, four numbers each (`water-ripples.ts`). */
  readonly ripples: Float32Array;
}

const GLOBALS = new WeakMap<GraphicsDevice, WaterGlobals>();

/** The shared uniform values of `device`: the materials hold them by reference. */
export function waterGlobals(device: GraphicsDevice): WaterGlobals {
  let globals = GLOBALS.get(device);
  if (globals === undefined) {
    globals = {
      time: new Float32Array(4),
      horizon: new Float32Array([0.6, 0.7, 0.75]),
      zenith: new Float32Array([0.4, 0.55, 0.65]),
      light: new Float32Array([1, 1, 1.4, 1]),
      ripples: new Float32Array(RIPPLE_SLOTS * 4),
    };
    GLOBALS.set(device, globals);
  }
  return globals;
}

/** The per surface uniforms, and the defaults a surface without its own would take. */
export const SURFACE_DEFAULTS: Readonly<Record<string, readonly number[]>> = {
  uWaterOffsets: [0, 0, 0, 0],
  uWaterSwell: [0, 0, 0, 0],
  uWaterShape: [1 / 10, 1 / 3, 0.5, 1 / 30],
  uWaterAxis: [1, 0, 0, 0.92],
  uWaterDeep: [0.03, 0.06, 0.06],
  uWaterAbsorb: [1, 0.6, 0.55],
  uWaterShore: [0.05, 0.08, 0.04, 10],
  uWaterBasin: [0, 0, 30, 6],
  uWaterEdge: [0.2, 0.4, 0.02, 0.02],
  uWaterBand: [0, 0.35, 2.5, 0.6],
};

function bindGlobals(material: StandardMaterial, device: GraphicsDevice): void {
  const globals = waterGlobals(device);
  // Stored by reference: the rig's writes reach every material of the device.
  material.setParameter('uWaterTime', globals.time);
  material.setParameter('uWaterSkyHorizon', globals.horizon);
  material.setParameter('uWaterSkyZenith', globals.zenith);
  material.setParameter('uWaterLight', globals.light);
  material.setParameter('uWaterRipples[0]', globals.ripples);
  for (const [name, value] of Object.entries(SURFACE_DEFAULTS)) {
    material.setParameter(name, Float32Array.from(value));
  }
}

function baseMaterial(name: string): StandardMaterial {
  const material = new StandardMaterial();
  material.name = name;
  material.diffuse = new Color(0, 0, 0);
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = 0.92;
  // The water mirrors the sky itself: the baked environment of emitters would show as panels.
  material.useSkybox = false;
  material.blendType = BLEND_NORMAL;
  material.opacity = 1;
  return material;
}

const MATERIALS = new WeakMap<GraphicsDevice, Map<Quality, StandardMaterial>>();
const BANDS = new WeakMap<GraphicsDevice, StandardMaterial>();

/** The water material of `device` on the tier of `quality`, made the first time. */
export function waterMaterial(device: GraphicsDevice, quality: Quality): StandardMaterial {
  let byTier = MATERIALS.get(device);
  if (byTier === undefined) {
    byTier = new Map();
    MATERIALS.set(device, byTier);
  }
  let material = byTier.get(quality);
  if (material === undefined) {
    material = baseMaterial(`water-${quality}`);
    const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
    for (const [name, code] of Object.entries(waterChunks(WATER_TIERS[quality]))) {
      chunks.set(name, code);
    }
    material.shaderChunksVersion = '2.8';
    bindGlobals(material, device);
    material.setParameter('uWaterNormalMap', waterNormalTexture(device));
    material.update();
    byTier.set(quality, material);
  }
  return material;
}

/** The material of the shore's wet band on `device`. */
export function bandMaterial(device: GraphicsDevice): StandardMaterial {
  let material = BANDS.get(device);
  if (material === undefined) {
    material = baseMaterial('water-shore-band');
    material.depthWrite = false;
    material.cull = CULLFACE_NONE;
    const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
    for (const [name, code] of Object.entries(bandChunks())) chunks.set(name, code);
    material.shaderChunksVersion = '2.8';
    bindGlobals(material, device);
    material.update();
    BANDS.set(device, material);
  }
  return material;
}

/** True for a material this module made: the audit's test of every water surface. */
export function isWaterMaterial(material: unknown): boolean {
  if (!(material instanceof StandardMaterial)) return false;
  return material.name.startsWith('water-');
}
