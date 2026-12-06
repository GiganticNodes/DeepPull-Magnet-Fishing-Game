import {
  Color,
  SEMANTIC_TEXCOORD5,
  SHADERLANGUAGE_GLSL,
  StandardMaterial,
  type AppBase,
  type GraphicsDevice,
} from 'playcanvas';

import { loadGroundTextures } from '../../assets/ground-textures.ts';
import { loadPavingTextures } from '../../assets/paving-textures.ts';
import { linearToSrgb } from '../../engine/math/color.ts';
import { SharedMaterial } from '../../engine/scene/shared-material.ts';
import { useWorldStore } from '../../state/world-store.ts';
import type { Quality } from '../../systems/quality.ts';
import { registerWetSurface } from '../sky/wet-surfaces.ts';
import { solidTexture } from './paving-material.ts';
import { ROAD_SCAN_LOOKS, ROAD_SCANS, ROAD_WET, roadScanOf, roadUniforms } from './road-look.ts';
import { groundMacroTexture } from './terrain-material.ts';

/**
 * The material of the road surfaces (bug 117, ADR 0007 points 2 and 8): the ribbons, their
 * aprons, and the junction corners (`Roads.tsx`) in one draw. The mesh keeps its colors (the
 * tone of every strip, its paint, a way's surface on the shoulder) and adds a surface stream
 * (`RoadMesh.surface`, bound as the attribute `aRoad` on `ROAD_SURFACE_SEMANTIC`): the detail
 * code, the offset across the road, the road meters, and the paint. The material draws the scan
 * of each detail in world space (1 BU = 1 m, `road-look.ts`), divided by its mean so the strip's
 * color keeps the tone, with its normal map and roughness, and lays a country road's wear over
 * the asphalt: darker tire tracks wandering gently along both lanes and an oily line between
 * them, rectangular repair patches with tar seams, sealed joints and transverse cracks, hairline
 * edge cracks and crazing in the worn tracks, and weathering over tens of meters. The paint stays
 * crisp at its drawn edges; specks of the asphalt show through it, a little more where tires run.
 *
 * The rain (`wet-surfaces.ts`) darkens `material_diffuse` and lifts `material_gloss`; the shader
 * reads the soak back from the gloss (`roadWetness`) and lays a film of water over the asphalt,
 * glossier where water stands in the tracks and low spots (`roadWetLook`). On the low preset
 * the normal maps and the second sample are skipped. Until the scans load, flat stand-ins of
 * their mean colors draw the tone alone.
 */

/** The vertex semantic of the road's surface stream (`RoadMesh.surface`). */
export const ROAD_SURFACE_SEMANTIC = SEMANTIC_TEXCOORD5;

const DECLARATION_VS = /* glsl */ `
attribute vec4 aRoad;
varying vec4 vRoad;
`;

const MAIN_END_VS = /* glsl */ `
vRoad = aRoad;
`;

const DECLARATION_PS = /* glsl */ `
varying vec4 vRoad;
`;

/** The fragment chunk of the road: every uniform of `roadUniforms` is declared in it. */
export const ROAD_DIFFUSE_CHUNK = /* glsl */ `
uniform vec3 material_diffuse;
uniform float material_gloss;
uniform sampler2D uRoadAsphaltAlbedo;
uniform sampler2D uRoadAsphaltNormal;
uniform sampler2D uRoadGravelAlbedo;
uniform sampler2D uRoadGravelNormal;
uniform sampler2D uRoadSoilAlbedo;
uniform sampler2D uRoadSoilNormal;
uniform sampler2D uGroundMacro;
// Per scan: x repeats per meter, y turn, z share of the second sample, w normal strength.
uniform vec4 uRoadAsphaltScan;
uniform vec4 uRoadGravelScan;
uniform vec4 uRoadSoilScan;
uniform vec3 uRoadAsphaltMean;
uniform vec3 uRoadGravelMean;
uniform vec3 uRoadSoilMean;
uniform vec3 uRoadAsphaltTint;
uniform vec3 uRoadAsphaltTone;
// x: 1 full detail, 0 the low preset, y: the scale of the dry gloss, z, w: patch tones.
uniform vec4 uRoadMode;
// x: half the carriageway, y: middle of a lane, z: half the track of a car, w: track width.
uniform vec4 uRoadLane;
// x, y: the tracks fade in over these road meters from a junction, z: track darkening,
// w: no patch nearer a junction.
uniform vec4 uRoadLaneFade;
// x: patch cell, y: patch chance, z, w: shortest and longest patch.
uniform vec4 uRoadPatch;
// x, y: narrowest and widest patch, z: transverse crack spacing, w: crack chance.
uniform vec4 uRoadCrack;
// x: dry gloss, y: soaked gloss, z: film roughness, w: standing water roughness.
uniform vec4 uRoadWet;
// x: loose ground's wet roughness, y: planks', z: standing water darkening, w: crack amount.
uniform vec4 uRoadWetLoose;
// Development only: 1 draws the old flat look for before and after shots.
uniform float uRoadFlat;

vec3 dRoadNormal;
float dRoadGloss;

vec3 roadTint() {
  #ifdef STD_DIFFUSE_VERTEX
  return vVertexColor.rgb;
  #else
  return vec3(0.5);
  #endif
}

vec2 roadTurn(vec2 p, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

// The world xz slope of a tangent space normal (OpenGL convention) sampled with
// uv = turn(angle) * world xz, as the terrain reads its scans.
vec2 roadSlope(vec3 tangentNormal, float angle) {
  return roadTurn(vec2(tangentNormal.x, -tangentNormal.y), -angle);
}

float roadHash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

// 1 on a line where d is 0, \`width\` meters to either side, antialiased over a pixel; a line
// thinner than a pixel fades with the share of the pixel it covers.
float roadLine(float d, float width) {
  float aa = max(fwidth(d), 1e-4);
  float line = 1.0 - smoothstep(width - aa, width + aa, abs(d));
  return line * clamp(2.0 * width / aa, 0.0, 1.0);
}

// A scan at a world point with explicit gradients (it is read inside branches): its albedo over
// its mean (detail around 1), its roughness, and the slope of its normal; a second, turned and
// larger sample blends in against the repeat.
vec4 roadScan(sampler2D albedoMap, sampler2D normalMap, vec4 scan, vec3 mean, vec2 xz, vec2 dx,
              vec2 dy, float share, bool full, out vec2 slope) {
  vec2 uv = roadTurn(xz, scan.y) * scan.x;
  vec2 gx = roadTurn(dx, scan.y) * scan.x;
  vec2 gy = roadTurn(dy, scan.y) * scan.x;
  vec4 tex = textureGrad(albedoMap, uv, gx, gy);
  slope = vec2(0.0);
  if (full) slope = roadSlope(textureGrad(normalMap, uv, gx, gy).xyz * 2.0 - 1.0, scan.y);
  if (full && share > 0.0) {
    float turn2 = scan.y + 1.9;
    float k = scan.x * 0.41;
    vec2 uv2 = roadTurn(xz, turn2) * k + vec2(0.37, 0.61);
    vec2 hx = roadTurn(dx, turn2) * k;
    vec2 hy = roadTurn(dy, turn2) * k;
    tex = mix(tex, textureGrad(albedoMap, uv2, hx, hy), share);
    slope = mix(slope, roadSlope(textureGrad(normalMap, uv2, hx, hy).xyz * 2.0 - 1.0, turn2), share);
  }
  slope *= scan.w;
  return vec4(clamp(tex.rgb / mean, 0.0, 4.0), tex.a);
}

void getAlbedo() {
  vec3 pos = vPositionW;
  vec3 tint = roadTint();
  float detail = vRoad.x;
  float across = vRoad.y;
  float along = vRoad.z;
  float paint = clamp(vRoad.w, 0.0, 1.0);
  float dist = 1.0 / gl_FragCoord.w;
  bool full = uRoadMode.x > 0.5;
  vec2 dx = dFdx(pos.xz);
  vec2 dy = dFdy(pos.xz);

  // Noise at a few wavelengths: weathering over a hundred meters and tens of meters, the
  // wander of the tracks and joints over meters, and a grain of centimeters.
  vec4 macro = texture2D(uGroundMacro, pos.xz * (1.0 / 37.0) + vec2(0.13, 0.41));
  vec4 macroFar = texture2D(uGroundMacro, pos.xz * (1.0 / 151.0) + vec2(0.57, 0.19));
  vec4 wobble = texture2D(uGroundMacro, pos.xz * (1.0 / 23.0) + vec2(0.29, 0.83));
  vec4 fine = texture2D(uGroundMacro, pos.xz * 0.31 + vec2(0.71, 0.29));
  vec4 net = texture2D(uGroundMacro, pos.xz * 0.16 + vec2(0.43, 0.07));

  // The share of each scan: one, or two neighbours on an apron.
  float wA = clamp(1.0 - detail, 0.0, 1.0);
  float wG = clamp(1.0 - abs(detail - 1.0), 0.0, 1.0);
  float wS = clamp(1.0 - abs(detail - 2.0), 0.0, 1.0);
  float wP = clamp(detail - 2.0, 0.0, 1.0);

  // The wear of the lanes, worked out everywhere so every derivative is taken in uniform flow.
  float halfWidth = uRoadLane.x;
  float a = abs(across);
  float onLane = 1.0 - smoothstep(halfWidth - 0.15, halfWidth + 0.05, a);
  float lane = smoothstep(uRoadLaneFade.x, uRoadLaneFade.y, along) * onLane;
  // Tire tracks: two darker bands per lane, wandering a little along the road.
  float sway = (macroFar.b - 0.5) * 0.5 + (wobble.g - 0.5) * 0.12;
  float inner = (a + sway - (uRoadLane.y - uRoadLane.z)) / uRoadLane.w;
  float outer = (a + sway - (uRoadLane.y + uRoadLane.z)) / uRoadLane.w;
  float track = max(exp(-inner * inner), exp(-outer * outer)) * lane * mix(0.55, 1.0, fine.b);
  float middle = (a + sway - uRoadLane.y) / 0.32;
  float drip = exp(-middle * middle) * lane * smoothstep(0.35, 0.8, fine.r);

  // Repair patches: at most one per lane in each cell of the road, a rectangle of other asphalt
  // inside the lane with a tar seam around it.
  float side = across < 0.0 ? 0.0 : 1.0;
  float cell = floor(along / uRoadPatch.x);
  float hasPatch = step(roadHash(vec2(cell, side + 3.1)), uRoadPatch.y);
  float patchLength = mix(uRoadPatch.z, uRoadPatch.w, roadHash(vec2(cell, side + 7.3)));
  float patchStart = cell * uRoadPatch.x
    + roadHash(vec2(cell, side + 11.9)) * (uRoadPatch.x - patchLength);
  float patchWidth = mix(uRoadCrack.x, uRoadCrack.y, roadHash(vec2(cell, side + 5.7)));
  float lowest = patchWidth * 0.5 + 0.15;
  float highest = max(lowest, halfWidth - 0.35 - patchWidth * 0.5);
  float patchAcross = mix(lowest, highest, roadHash(vec2(cell, side + 13.1))) * (side * 2.0 - 1.0);
  vec2 box = vec2(
    abs(along - (patchStart + patchLength * 0.5)) - patchLength * 0.5,
    abs(across - patchAcross) - patchWidth * 0.5);
  float patchEdge = max(box.x, box.y) + (fine.a - 0.5) * 0.03;
  float patchAa = max(fwidth(patchEdge), 1e-4);
  float patchLane = lane * smoothstep(uRoadLaneFade.w, uRoadLaneFade.w + 8.0, along);
  float patchIn = (1.0 - smoothstep(-patchAa, patchAa, patchEdge)) * hasPatch * patchLane;
  float seam = roadLine(patchEdge, 0.014) * hasPatch * patchLane;
  float patchTone = mix(uRoadMode.z, uRoadMode.w, roadHash(vec2(cell, side + 17.7)));

  // Cracks: a sealed joint wandering along the middle in some stretches, transverse cracks
  // (some sealed with tar), hairline cracks a little inside the edges where the road is old,
  // and crazing in the worn tracks seen up close.
  float crackZone = smoothstep(0.5, 0.68, macroFar.r);
  float joint = across + (wobble.b - 0.5) * 0.5 + (fine.g - 0.5) * 0.06;
  float sealedJoint = roadLine(joint, 0.016) * smoothstep(0.45, 0.62, macro.b) * lane;
  float edgeCrack = roadLine(
    a - (halfWidth - 0.5) + (wobble.r - 0.5) * 0.4 + (fine.a - 0.5) * 0.05, 0.005)
    * crackZone * onLane;
  float crackCell = floor(along / uRoadCrack.z);
  float crackAt = (crackCell + 0.5) * uRoadCrack.z + (roadHash(vec2(crackCell, 1.7)) - 0.5) * 6.0;
  float slant = (roadHash(vec2(crackCell, 4.1)) - 0.5) * 0.25;
  float crackSealed = step(0.5, roadHash(vec2(crackCell, 2.9)));
  float transverse = roadLine(
    along - crackAt - across * slant + (fine.b - 0.5) * 0.12 + (wobble.a - 0.5) * 0.3,
    mix(0.005, 0.014, crackSealed))
    * step(roadHash(vec2(crackCell, 9.3)), uRoadCrack.w) * lane;
  float iso = net.a - 0.5;
  float isoWidth = max(fwidth(iso), 1e-4);
  float crazing = (1.0 - smoothstep(0.0, isoWidth * 1.2, abs(iso)))
    * smoothstep(0.62, 0.78, macro.a) * max(track, 0.25) * lane
    * (1.0 - smoothstep(10.0, 28.0, dist));
  float cracks = clamp(edgeCrack + transverse * (1.0 - crackSealed) + crazing * 0.8, 0.0, 1.0)
    * uRoadWetLoose.w;
  float tar = clamp(sealedJoint + transverse * crackSealed + seam, 0.0, 1.0) * uRoadWetLoose.w;

  // The scans of the details here.
  float share = smoothstep(0.3, 0.7, macro.b);
  vec3 scanDetail = vec3(0.0);
  float rough = 0.0;
  vec2 slope = vec2(0.0);
  vec2 s;
  if (wA > 0.001) {
    vec4 t = roadScan(uRoadAsphaltAlbedo, uRoadAsphaltNormal, uRoadAsphaltScan, uRoadAsphaltMean,
                      pos.xz, dx, dy, uRoadAsphaltScan.z * share, full, s);
    scanDetail += wA * t.rgb;
    rough += wA * t.a;
    slope += wA * s;
  }
  if (wG > 0.001) {
    vec4 t = roadScan(uRoadGravelAlbedo, uRoadGravelNormal, uRoadGravelScan, uRoadGravelMean,
                      pos.xz, dx, dy, uRoadGravelScan.z * share, full, s);
    scanDetail += wG * t.rgb;
    rough += wG * t.a;
    slope += wG * s;
  }
  if (wS > 0.001) {
    vec4 t = roadScan(uRoadSoilAlbedo, uRoadSoilNormal, uRoadSoilScan, uRoadSoilMean,
                      pos.xz, dx, dy, uRoadSoilScan.z * share, full, s);
    scanDetail += wS * t.rgb;
    rough += wS * t.a;
    slope += wS * s;
  }
  scanDetail += wP * vec3(1.0);
  rough += wP * 0.75;

  // Paint: crisp at its drawn edges, specks of the asphalt showing through, more in the tracks;
  // it fills the aggregate, so the scan shows only faintly in it.
  float wornPaint = paint * clamp(0.2 * smoothstep(0.55, 0.85, fine.a) + 0.35 * track, 0.0, 0.6);
  float painted = paint - wornPaint;
  vec3 albedo = mix(tint, uRoadAsphaltTint, wornPaint)
    * mix(scanDetail, mix(vec3(1.0), scanDetail, 0.3), painted);
  rough = mix(rough, 0.6, painted);
  slope *= 1.0 - 0.6 * painted;

  // Large scale tone: weathering, and paler oxidized stretches of old asphalt.
  albedo *= mix(vec3(1.0), uRoadAsphaltTone, wA * (1.0 - paint));
  albedo *= mix(0.88, 1.08, macro.r) * mix(0.93, 1.06, macroFar.g);
  float pale = smoothstep(0.55, 0.85, macroFar.b) * wA * (1.0 - painted);
  albedo = mix(albedo, albedo * vec3(1.08, 1.09, 1.12), pale);

  // The asphalt's wear.
  float bare = wA * (1.0 - painted);
  albedo *= 1.0 - uRoadLaneFade.z * track * bare;
  rough = mix(rough, rough * 0.8, track * wA);
  albedo *= 1.0 - 0.1 * drip * bare;
  albedo = mix(albedo, albedo * patchTone, patchIn * bare);
  rough = mix(rough, rough * 0.9, patchIn * wA);
  slope *= 1.0 - 0.45 * patchIn * wA;
  albedo *= 1.0 - 0.5 * tar * wA;
  rough = mix(rough, 0.45, tar * wA);
  albedo *= 1.0 - 0.55 * cracks * bare;
  rough = mix(rough, 1.0, cracks * bare);
  slope *= 1.0 - 0.5 * cracks * wA;

  // The gravel shoulder darkens toward the soil and grass at its outer edge.
  float fringe = smoothstep(halfWidth + 0.55, halfWidth + 1.0, a) * wG;
  albedo *= 1.0 - 0.2 * fringe;
  rough = mix(rough, 1.0, fringe * 0.3);

  // Rain: the soak read back from \`material_gloss\`, water standing in the tracks and dips.
  float wet = clamp((material_gloss - uRoadWet.x) / (uRoadWet.y - uRoadWet.x), 0.0, 1.0);
  float dip = smoothstep(0.66, 0.82, macro.g) * onLane;
  float water = clamp(max(track * 0.85, dip) + seam * 0.5, 0.0, 1.0) * wA;
  float pooled = water * smoothstep(0.35, 1.0, wet);
  albedo *= 1.0 - uRoadWetLoose.z * pooled;
  float film = mix(uRoadWet.z, uRoadWet.w, pooled);
  float floorRough = wA * film + (wG + wS) * uRoadWetLoose.x + wP * uRoadWetLoose.y;
  float coverage = wet * (0.65 + 0.35 * pooled);
  rough = mix(rough, min(rough, floorRough), coverage);

  dAlbedo = material_diffuse * albedo;
  // Dry, no surface shines like plastic; soaked, the water film gives its full gloss.
  dRoadGloss = (1.0 - rough) * mix(uRoadMode.y, 1.0, coverage);

  // The detail normal, fading with distance so far roads do not sparkle.
  vec3 n = normalize(dVertexNormalW);
  float strength = 1.0 - 0.7 * smoothstep(20.0, 90.0, dist);
  strength *= 1.0 - 0.5 * coverage;
  dRoadNormal = normalize(vec3(n.x + slope.x * strength, n.y, n.z + slope.y * strength));

  if (uRoadFlat > 0.5) {
    dAlbedo = material_diffuse * tint;
    dRoadNormal = n;
    dRoadGloss = max(material_gloss, 0.08);
  }
}
`;

const NORMAL_CHUNK = /* glsl */ `
void getNormal() {
  dNormalW = dRoadNormal;
}
`;

const GLOSS_CHUNK = /* glsl */ `
void getGlossiness() {
  dGlossiness = dRoadGloss + 0.0000001;
}
`;

function applyUniforms(material: StandardMaterial, quality: Quality): void {
  for (const [name, value] of Object.entries(roadUniforms(quality))) {
    material.setParameter(name, new Float32Array(value));
  }
}

/** The sampler names of a scan. */
function samplersOf(scan: string): { readonly albedo: string; readonly normal: string } {
  const name = `${scan.charAt(0).toUpperCase()}${scan.slice(1)}`;
  return { albedo: `uRoad${name}Albedo`, normal: `uRoad${name}Normal` };
}

/** Every road material made so far, to give them their scans and the preset. */
const made = new Set<StandardMaterial>();

function build(device: GraphicsDevice): StandardMaterial {
  const material = new StandardMaterial();
  material.name = 'road';
  material.diffuseVertexColor = true;
  material.flatShading = false;
  material.useMetalness = true;
  material.metalness = 0;
  material.diffuse = new Color(1, 1, 1);
  // The dry gloss `wet-surfaces.ts` lifts in the rain; the shader reads the soak back from it.
  material.gloss = ROAD_WET.dryGloss;
  // The road surfaces sit a few centimeters above the flat ground under them; a depth bias keeps
  // them in front of it at any distance, so they never flicker into the terrain.
  material.depthBias = -2;
  material.slopeDepthBias = -2;
  const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
  chunks.set('litUserDeclarationVS', DECLARATION_VS);
  chunks.set('litUserMainEndVS', MAIN_END_VS);
  chunks.set('litUserDeclarationPS', DECLARATION_PS);
  chunks.set('diffusePS', ROAD_DIFFUSE_CHUNK);
  chunks.set('normalMapPS', NORMAL_CHUNK);
  chunks.set('glossPS', GLOSS_CHUNK);
  // The chunk API these chunks follow (PlayCanvas 2.8 and later).
  material.shaderChunksVersion = '2.8';
  material.setAttribute('aRoad', ROAD_SURFACE_SEMANTIC);
  applyUniforms(material, useWorldStore.getState().quality);
  material.setParameter('uGroundMacro', groundMacroTexture(device));
  material.setParameter('uRoadFlat', 0);
  for (const scan of ROAD_SCANS) {
    const mean = roadScanOf(scan).mean.map(linearToSrgb);
    const samplers = samplersOf(scan);
    material.setParameter(
      samplers.albedo,
      solidTexture(
        device,
        `road-${scan}-stand-in`,
        [mean[0] ?? 0, mean[1] ?? 0, mean[2] ?? 0, 0.85],
        true,
      ),
    );
    material.setParameter(
      samplers.normal,
      solidTexture(device, `road-${scan}-flat`, [0.5, 0.5, 1, 1], false),
    );
  }
  material.update();
  // Wet roads darken and shine in the rain.
  registerWetSurface(material, 'road');
  made.add(material);
  return material;
}

/** The shared material of the road surfaces, made once per graphics device. */
export const ROAD_MATERIAL = new SharedMaterial('road', build);

// The low preset draws the scans without their normal maps and second sample.
useWorldStore.subscribe((state, previous) => {
  if (state.quality === previous.quality) return;
  for (const material of made) applyUniforms(material, state.quality);
});

const attached = new WeakSet<AppBase>();

/**
 * Gives the road material of `app`'s device its scans once they load (the paving sets and the
 * terrain's soil, loaded once per application). Safe to call more than once.
 */
export function attachRoadTextures(app: AppBase): void {
  if (attached.has(app)) return;
  attached.add(app);
  const device = app.graphicsDevice;
  void Promise.all([loadPavingTextures(app), loadGroundTextures(app)]).then(([paving, ground]) => {
    const material = ROAD_MATERIAL.get(device);
    for (const scan of ROAD_SCANS) {
      const texture = ROAD_SCAN_LOOKS[scan].texture;
      const set = 'paving' in texture ? paving.get(texture.paving) : ground.get(texture.ground);
      if (set === undefined) continue;
      const samplers = samplersOf(scan);
      material.setParameter(samplers.albedo, set.albedo);
      material.setParameter(samplers.normal, set.normal);
    }
  });
}

/**
 * Development switch for before and after checks: `window.deepPullRoads.flat(true)` draws the
 * old flat roads.
 */
export function exposeRoadDebug(app: AppBase): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return;
  (window as unknown as Record<string, unknown>).deepPullRoads = {
    flat: (on: boolean) => {
      ROAD_MATERIAL.peek(app.graphicsDevice)?.setParameter('uRoadFlat', on ? 1 : 0);
      return on;
    },
  };
}
