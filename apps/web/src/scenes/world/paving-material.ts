import {
  ADDRESS_REPEAT,
  Color,
  PIXELFORMAT_RGBA8,
  PIXELFORMAT_SRGBA8,
  SHADERLANGUAGE_GLSL,
  StandardMaterial,
  Texture,
  type AppBase,
  type GraphicsDevice,
} from 'playcanvas';

import { GROUND_TEXTURES, loadGroundTextures } from '../../assets/ground-textures.ts';
import { PAVING_TEXTURES, loadPavingTextures } from '../../assets/paving-textures.ts';
import { linearColor, linearToSrgb } from '../../engine/math/color.ts';
import { SharedMaterial } from '../../engine/scene/shared-material.ts';
import { useWorldStore } from '../../state/world-store.ts';
import type { Quality } from '../../systems/quality.ts';
import { registerWetSurface } from '../sky/wet-surfaces.ts';
import {
  KERB_COLOR,
  PAVING_KINDS,
  PAVING_LOOKS,
  type PavingKind,
  type PavingLook,
} from './paving-look.ts';
import { groundMacroTexture } from './terrain-material.ts';

/**
 * The materials of the paved ground (bug 112, ADR 0007 points 2 and 8): one per kind of paving
 * (`paving-look.ts`), each drawing its scanned texture set in world space (1 BU = 1 m, so every
 * piece has the same scale), divided by the scan's mean and tinted to the kind's color, with the
 * roughness of the scan and its normal map. Against the repeat and the look of a placeholder:
 * the terrain's tiling macro noise lays wear, damp, and weathering patches over tens of meters,
 * random scans blend in a second, turned and larger sample, and each piece has its own tone.
 * The edges come from the mesh (`paving-mesh.ts`): where a piece meets the grass its edge band
 * frays raggedly into it (the cut shows the real terrain under the piece) over a dirty fringe,
 * Town's square has a kerb of long granite edging stones and the grime gathered along it; the
 * forecourts have their slab joints and the driveways their polished wheel tracks.
 *
 * The rain (`wet-surfaces.ts`) moves `material_diffuse` and `material_gloss`: the scans' gloss
 * is the floor, the wet gloss lifts it. On the low preset the normal maps and the second sample
 * are skipped. Until the scans load, flat stand-ins of their mean colors draw the tone alone.
 */

const DIFFUSE_CHUNK = /* glsl */ `
uniform vec3 material_diffuse;
uniform sampler2D uPaveAlbedo;
uniform sampler2D uPaveNormal;
uniform sampler2D uGroundMacro;
uniform vec3 uPaveMean;
uniform vec3 uPaveColor;
uniform vec3 uPaveKerbColor;
// x: repeats per meter, y: turn, z: share of the second sample, w: 1 full detail, 0 low.
uniform vec4 uPaveTile;
// x: ragged share, y: fringe strength, z: kerb share of the band, w: band meters.
uniform vec4 uPaveEdge;
// x: joint spacing (0 none), y: wheel tracks, z: normal strength, w: gloss scale.
uniform vec4 uPaveMarks;
// Oil stains (bug 117): their strength (0 none), and up to eight stains: x, z, radius, strength.
uniform float uPaveStain;
uniform vec4 uPaveStains[8];
// Development only: 1 draws the old flat look for before and after shots.
uniform float uPaveFlat;

vec3 dPaveNormal;
float dPaveRough;

// The seed, edge share, and frame of the piece (\`paving-mesh.ts\`). PlayCanvas declares the
// varying only for a mesh with vertex colors.
vec4 paveData() {
  #ifdef STD_DIFFUSE_VERTEX
  return vVertexColor;
  #else
  return vec4(0.5, 1.0, 0.0, 0.0);
  #endif
}

vec2 paveTurn(vec2 p, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

// The world xz slope of a tangent space normal (OpenGL convention) sampled with
// uv = turn(angle) * world xz, as the terrain reads its scans.
vec2 paveSlope(vec3 tangentNormal, float angle) {
  return paveTurn(vec2(tangentNormal.x, -tangentNormal.y), -angle);
}

// 1 on a line where d is 0, \`width\` meters wide, antialiased over a pixel.
float paveLine(float d, float width) {
  float aa = max(fwidth(d), 1e-4);
  return 1.0 - smoothstep(width - aa, width + aa, abs(d));
}

float paveHash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void getAlbedo() {
  vec3 pos = vPositionW;
  vec4 data = paveData();
  float seed = data.r;
  float edge = clamp(data.g, 0.0, 1.0);
  vec2 local = data.ba;
  float dist = 1.0 / gl_FragCoord.w;
  bool full = uPaveTile.w > 0.5;

  // Noise at a few wavelengths: weathering over tens of meters, patches over meters, and a fine
  // grain of about ten centimeters for the ragged edge.
  vec4 macro = texture2D(uGroundMacro, pos.xz * (1.0 / 37.0) + vec2(0.13, 0.41));
  vec4 macroFar = texture2D(uGroundMacro, pos.xz * (1.0 / 151.0) + vec2(0.57, 0.19));
  vec4 fine = texture2D(uGroundMacro, pos.xz * 0.31 + vec2(0.71, 0.29));

  // The scan in world space, turned so laid rows follow the street.
  vec2 uv = paveTurn(pos.xz, uPaveTile.y) * uPaveTile.x;
  vec4 tex = texture2D(uPaveAlbedo, uv);
  vec2 slope = vec2(0.0);
  if (full) slope = paveSlope(texture2D(uPaveNormal, uv).xyz * 2.0 - 1.0, uPaveTile.y);
  if (full && uPaveTile.z > 0.0) {
    float turn2 = uPaveTile.y + 1.9;
    vec2 uv2 = paveTurn(pos.xz, turn2) * (uPaveTile.x * 0.41) + vec2(0.37, 0.61);
    float share = uPaveTile.z * smoothstep(0.3, 0.7, macro.b);
    tex = mix(tex, texture2D(uPaveAlbedo, uv2), share);
    slope = mix(slope, paveSlope(texture2D(uPaveNormal, uv2).xyz * 2.0 - 1.0, turn2), share);
  }
  vec3 albedo = clamp(tex.rgb / uPaveMean, 0.0, 4.0) * uPaveColor;
  float rough = tex.a;

  // Large scale tone: weathering, damp and dusty patches, and the piece's own tone.
  albedo *= mix(0.86, 1.1, macro.r) * mix(0.92, 1.06, macroFar.g) * mix(0.95, 1.05, seed);
  float damp = smoothstep(0.62, 0.86, macro.g);
  albedo *= 1.0 - 0.18 * damp;
  rough = mix(rough, rough * 0.9, damp);

  // Concrete slabs: joints every few meters in the piece's frame, each slab its own tone.
  if (uPaveMarks.x > 0.0) {
    vec2 cell = local / uPaveMarks.x;
    vec2 nearest = floor(cell + 0.5);
    vec2 toJoint = (cell - nearest) * uPaveMarks.x;
    float joint = max(paveLine(toJoint.x, 0.007), paveLine(toJoint.y, 0.007));
    float slab = paveHash(floor(cell) + seed * 17.0);
    albedo *= mix(0.95, 1.05, slab) * (1.0 - 0.5 * joint);
    rough = mix(rough, 1.0, joint);
    slope *= 1.0 - joint;
  }

  // Oil and fuel stains: dark, a little glossy, mottled, with a darker rim where the oil dried.
  if (uPaveStain > 0.0) {
    float stain = 0.0;
    float rim = 0.0;
    float ragged = (fine.a - 0.5) * 0.25 + (fine.b - 0.5) * 0.15;
    for (int i = 0; i < 8; i++) {
      vec4 spot = uPaveStains[i];
      if (spot.z <= 0.0) continue;
      float d = length(pos.xz - spot.xy) / spot.z + ragged;
      stain = max(stain, (1.0 - smoothstep(0.2, 1.0, d)) * spot.w);
      rim = max(rim, (1.0 - smoothstep(0.0, 0.07, abs(d - 0.82))) * spot.w);
    }
    stain *= uPaveStain * mix(0.75, 1.0, fine.r);
    albedo *= mix(vec3(1.0), vec3(0.3, 0.29, 0.28), stain * 0.9);
    albedo *= 1.0 - 0.22 * rim * uPaveStain;
    rough = mix(rough, rough * 0.55, stain);
  }

  // Wheel tracks: two polished, lighter bands along the piece, a darker drip line between.
  if (uPaveMarks.y > 0.0) {
    float across = abs(local.x);
    float track = exp(-pow((across - 0.78) / 0.24, 2.0)) * uPaveMarks.y;
    float drip = exp(-pow(local.x / 0.28, 2.0)) * uPaveMarks.y;
    track *= mix(0.6, 1.0, fine.b);
    albedo *= (1.0 + 0.09 * track) * (1.0 - 0.1 * drip * fine.r);
    rough = mix(rough, rough * 0.8, track);
  }

  // The edge: where the piece meets the grass it frays raggedly into it over a dirty fringe
  // (the cut itself comes last, after every derivative is taken).
  float fringe = 1.0 - smoothstep(0.0, 1.0, edge);
  float cut = -1.0;
  if (uPaveEdge.x > 0.0) {
    float grain = fine.a * 0.65 + fine.b * 0.35;
    cut = uPaveEdge.x * (0.15 + 0.85 * grain);
    fringe = 1.0 - smoothstep(cut, min(1.0, cut + 0.45), edge);
  }
  albedo = mix(albedo, albedo * vec3(0.74, 0.68, 0.58), fringe * uPaveEdge.y);
  rough = mix(rough, 1.0, fringe * 0.4);

  // Town's square: a kerb of long granite edging stones along the grass, with a joint between
  // the kerb and the setts and between the stones.
  if (uPaveEdge.z > 0.0) {
    float meters = edge * uPaveEdge.w;
    float kerbWidth = uPaveEdge.z * uPaveEdge.w;
    float radius = length(local);
    float along = atan(local.y, local.x) * radius;
    float stone = floor(along / 0.95);
    float toJoint = (fract(along / 0.95 + 0.5) - 0.5) * 0.95;
    float kerb = 1.0 - smoothstep(kerbWidth - 0.004, kerbWidth + 0.004, meters);
    float seam = paveLine(meters - kerbWidth, 0.006);
    float stoneJoint = paveLine(toJoint, 0.004) * kerb;
    vec4 speck = texture2D(uGroundMacro, pos.xz * 2.1 + vec2(0.11, 0.83));
    vec3 granite = uPaveKerbColor * mix(0.84, 1.1, speck.a) * mix(0.93, 1.06, paveHash(vec2(stone, seed)));
    // Worn down the middle of the stone, darker where the grass meets it.
    granite *= mix(0.9, 1.0, smoothstep(0.0, 0.06, meters));
    albedo = mix(albedo, granite, kerb);
    albedo *= 1.0 - 0.55 * max(seam, stoneJoint);
    rough = mix(rough, mix(0.62, 0.78, speck.b), kerb);
    slope *= 1.0 - kerb;
  }

  dAlbedo = material_diffuse * albedo;
  dPaveRough = rough;

  // The detail normal, fading with distance so far paving does not sparkle.
  vec3 n = normalize(dVertexNormalW);
  float strength = uPaveMarks.z * (1.0 - 0.7 * smoothstep(20.0, 90.0, dist));
  dPaveNormal = normalize(vec3(n.x + slope.x * strength, n.y, n.z + slope.y * strength));

  if (uPaveFlat > 0.5) {
    dAlbedo = material_diffuse * uPaveColor;
    dPaveNormal = n;
    dPaveRough = 0.95;
  } else if (edge < cut) {
    discard;
  }
}
`;

const NORMAL_CHUNK = /* glsl */ `
void getNormal() {
  dNormalW = dPaveNormal;
}
`;

const GLOSS_CHUNK = /* glsl */ `
uniform float material_gloss;
void getGlossiness() {
  // The scans' own gloss is the floor; the rain lifts \`material_gloss\` above it.
  dGlossiness = max((1.0 - dPaveRough) * uPaveMarks.w, material_gloss) + 0.0000001;
}
`;

/** The tile size and mean color of a look's scan, from the generated lists. */
export function pavingScanOf(look: PavingLook): {
  readonly tileMeters: number;
  readonly mean: readonly [number, number, number];
} {
  const info =
    'paving' in look.texture
      ? PAVING_TEXTURES.get(look.texture.paving)
      : GROUND_TEXTURES.get(look.texture.ground);
  if (info === undefined) {
    // A list without the set: the tone alone, at a meter a repeat.
    const mean = linearColor(look.color);
    return { tileMeters: 1, mean: [mean[0], mean[1], mean[2]] };
  }
  return { tileMeters: info.tileMeters, mean: info.mean };
}

/** An oil stain of a paving kind: its middle in the world, radius, and strength (0 to 1). */
export interface PavingStain {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly strength: number;
}

/** How many stains a paving material draws at most. */
export const MAX_PAVING_STAINS = 8;

/** The stains each kind draws, set by the scene that lays it (`setPavingStains`). */
const stainsByKind = new Map<PavingKind, readonly PavingStain[]>();

/** The `uPaveStains` array of some stains: four floats each, unused slots of radius 0. */
export function stainUniform(stains: readonly PavingStain[]): number[] {
  const values = Array.from({ length: MAX_PAVING_STAINS * 4 }, () => 0);
  stains.slice(0, MAX_PAVING_STAINS).forEach((stain, index) => {
    values[index * 4] = stain.x;
    values[index * 4 + 1] = stain.z;
    values[index * 4 + 2] = stain.radius;
    values[index * 4 + 3] = stain.strength;
  });
  return values;
}

/** The uniforms of a kind's material that do not change while the game runs. */
export function pavingUniforms(kind: PavingKind, quality: Quality): Record<string, number[]> {
  const look = PAVING_LOOKS[kind];
  const scan = pavingScanOf(look);
  return {
    uPaveStain: [look.stains],
    'uPaveStains[0]': stainUniform(stainsByKind.get(kind) ?? []),
    uPaveMean: [...scan.mean],
    uPaveColor: [...linearColor(look.color)],
    uPaveKerbColor: [...linearColor(KERB_COLOR)],
    uPaveTile: [1 / scan.tileMeters, look.turn, look.antiTile, quality === 'low' ? 0 : 1],
    uPaveEdge: [look.ragged, look.fringe, look.kerb / look.band, look.band],
    uPaveMarks: [look.joints, look.tracks, look.relief, look.gloss],
  };
}

/** A one texel tiling texture: the stand-in of a scan until it loads. */
export function solidTexture(
  device: GraphicsDevice,
  name: string,
  rgba: readonly [number, number, number, number],
  srgb: boolean,
): Texture {
  const texture = new Texture(device, {
    name,
    width: 1,
    height: 1,
    format: srgb ? PIXELFORMAT_SRGBA8 : PIXELFORMAT_RGBA8,
    mipmaps: false,
    addressU: ADDRESS_REPEAT,
    addressV: ADDRESS_REPEAT,
  });
  texture.lock().set(rgba.map((value) => Math.round(value * 255)));
  texture.unlock();
  return texture;
}

function applyUniforms(material: StandardMaterial, kind: PavingKind, quality: Quality): void {
  for (const [name, value] of Object.entries(pavingUniforms(kind, quality))) {
    // A float uniform takes a number; vectors and arrays take their floats.
    material.setParameter(name, value.length === 1 ? (value[0] ?? 0) : new Float32Array(value));
  }
}

/** Every paving material made so far, by device, to give them their scans and the preset. */
const made = new Map<PavingKind, Set<StandardMaterial>>();

function build(device: GraphicsDevice, kind: PavingKind): StandardMaterial {
  const material = new StandardMaterial();
  material.name = `paving-${kind}`;
  material.diffuseVertexColor = true;
  material.flatShading = false;
  material.useMetalness = true;
  material.metalness = 0;
  material.diffuse = new Color(1, 1, 1);
  // The dry gloss of `wet-surfaces.ts`: the scans' own gloss sits above it until the rain.
  material.gloss = 0.05;
  const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
  chunks.set('diffusePS', DIFFUSE_CHUNK);
  chunks.set('normalMapPS', NORMAL_CHUNK);
  chunks.set('glossPS', GLOSS_CHUNK);
  // The chunk API these chunks follow (PlayCanvas 2.8 and later).
  material.shaderChunksVersion = '2.8';
  applyUniforms(material, kind, useWorldStore.getState().quality);
  material.setParameter('uGroundMacro', groundMacroTexture(device));
  material.setParameter('uPaveFlat', 0);
  const mean = pavingScanOf(PAVING_LOOKS[kind]).mean.map(linearToSrgb);
  material.setParameter(
    'uPaveAlbedo',
    solidTexture(
      device,
      `paving-${kind}-stand-in`,
      [mean[0] ?? 0, mean[1] ?? 0, mean[2] ?? 0, 0.8],
      true,
    ),
  );
  material.setParameter(
    'uPaveNormal',
    solidTexture(device, `paving-${kind}-flat`, [0.5, 0.5, 1, 1], false),
  );
  material.update();
  // Wet paving darkens and shines in the rain.
  registerWetSurface(material, 'paving');
  let set = made.get(kind);
  if (set === undefined) {
    set = new Set();
    made.set(kind, set);
  }
  set.add(material);
  return material;
}

/** The shared material of each kind of paving, made once per graphics device. */
export const PAVING_MATERIALS: Readonly<Record<PavingKind, SharedMaterial<StandardMaterial>>> =
  Object.fromEntries(
    PAVING_KINDS.map((kind) => [
      kind,
      new SharedMaterial(`paving-${kind}`, (device) => build(device, kind)),
    ]),
  ) as Record<PavingKind, SharedMaterial<StandardMaterial>>;

/** Gives a paving kind its oil stains (the fuel station's slab), on every device. */
export function setPavingStains(kind: PavingKind, stains: readonly PavingStain[]): void {
  stainsByKind.set(kind, stains);
  const quality = useWorldStore.getState().quality;
  for (const material of made.get(kind) ?? []) applyUniforms(material, kind, quality);
}

// The low preset draws the scans without their normal maps and second sample.
useWorldStore.subscribe((state, previous) => {
  if (state.quality === previous.quality) return;
  for (const [kind, materials] of made) {
    for (const material of materials) applyUniforms(material, kind, state.quality);
  }
});

const attached = new WeakSet<AppBase>();

/**
 * Gives the paving materials of `app`'s device their scans once they load (the paving sets, and
 * the terrain's soil for packed earth). Safe to call from every scene that draws paving.
 */
export function attachPavingTextures(app: AppBase): void {
  if (attached.has(app)) return;
  attached.add(app);
  const device = app.graphicsDevice;
  void Promise.all([loadPavingTextures(app), loadGroundTextures(app)]).then(([paving, ground]) => {
    for (const kind of PAVING_KINDS) {
      const look = PAVING_LOOKS[kind];
      const set =
        'paving' in look.texture
          ? paving.get(look.texture.paving)
          : ground.get(look.texture.ground);
      if (set === undefined) continue;
      const material = PAVING_MATERIALS[kind].get(device);
      material.setParameter('uPaveAlbedo', set.albedo);
      material.setParameter('uPaveNormal', set.normal);
    }
  });
}

/**
 * Development switch for before and after checks: `window.deepPullPaving.flat(true)` draws the
 * old flat paving.
 */
export function exposePavingDebug(app: AppBase): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return;
  (window as unknown as Record<string, unknown>).deepPullPaving = {
    flat: (on: boolean) => {
      for (const kind of PAVING_KINDS) {
        PAVING_MATERIALS[kind].peek(app.graphicsDevice)?.setParameter('uPaveFlat', on ? 1 : 0);
      }
      return on;
    },
  };
}
