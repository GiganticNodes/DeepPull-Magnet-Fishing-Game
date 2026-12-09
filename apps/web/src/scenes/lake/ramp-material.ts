import {
  Color,
  SHADERLANGUAGE_GLSL,
  StandardMaterial,
  type AppBase,
  type GraphicsDevice,
} from 'playcanvas';

import {
  GROUND_TEXTURES,
  loadGroundTextures,
  type GroundLayer,
} from '../../assets/ground-textures.ts';
import {
  PAVING_TEXTURES,
  loadPavingTextures,
  type PavingSet,
} from '../../assets/paving-textures.ts';
import { linearColor, linearToSrgb } from '../../engine/math/color.ts';
import { SharedMaterial } from '../../engine/scene/shared-material.ts';
import { useWorldStore } from '../../state/world-store.ts';
import type { RampStyle } from '../../systems/locations/shore-ramps.ts';
import type { Quality } from '../../systems/quality.ts';
import { registerWetSurface } from '../sky/wet-surfaces.ts';
import { solidTexture } from '../world/paving-material.ts';
import { groundMacroTexture } from '../world/terrain-material.ts';

/**
 * The materials of the ramps out of the water (`systems/locations/shore-ramps.ts`, ADR 0007
 * points 2 and 8): the scanned texture sets the world already draws (the paving's gravel and
 * concrete, the terrain's soil and rock), mapped from three sides in world space so the slopes,
 * the flanks, and the walls never stretch, divided by the scan's mean and tinted to the ramp's
 * own tone, with the scan's roughness and its normal map. The terrain's macro noise lays
 * weathering over them. Under the water line the surface darkens and takes a film of algae, and
 * a damp band just above it stays dark and glossy (the level comes per mesh instance,
 * `uRampLevel`). The rain (`wet-surfaces.ts`) moves `material_diffuse` and `material_gloss`
 * as on the paving. On the low preset the normal maps are skipped. Until the scans load, flat
 * stand-ins of their mean colors draw the tone alone.
 */

/** What draws the walking surface of a ramp and what draws its sides. */
export type RampPart = 'top' | 'sides';

export const RAMP_PARTS: readonly RampPart[] = ['top', 'sides'];

/** The texture set of a look: a paving set or a terrain layer. */
export type RampTexture = { readonly paving: PavingSet } | { readonly ground: GroundLayer };

export interface RampLook {
  readonly texture: RampTexture;
  /** The sRGB color the albedo averages to: the scan brings the detail, this the tone. */
  readonly color: string;
  /** Repeats of the scan per its own tile, so a ramp's grain matches the paving around it. */
  readonly scale: number;
  /** Strength of the normal map. */
  readonly relief: number;
  /** Scale of the scan's gloss (one minus roughness): below 1, nothing shines like plastic. */
  readonly gloss: number;
}

/** The looks of each ramp style's surface and sides. */
export const RAMP_LOOKS: Readonly<Record<RampStyle, Readonly<Record<RampPart, RampLook>>>> = {
  // A slipway of packed sandy gravel worn into the bank, its edges of bare earth.
  gravel: {
    top: { texture: { paving: 'gravel' }, color: '#9b917e', scale: 1, relief: 0.9, gloss: 0.45 },
    sides: { texture: { ground: 'soil' }, color: '#6f5f4b', scale: 1, relief: 0.8, gloss: 0.4 },
  },
  // A poured boat ramp: weathered concrete, a little rougher on the sides.
  concrete: {
    top: { texture: { paving: 'concrete' }, color: '#8d8a84', scale: 1, relief: 1, gloss: 0.5 },
    sides: {
      texture: { paving: 'concrete' },
      color: '#85827c',
      scale: 1.3,
      relief: 1,
      gloss: 0.45,
    },
  },
  // Crushed quarry stone packed between walls of dry laid quarried blocks, in the warm grey of
  // the quarry's own weathered ledges (`quarry-lake.py`: 68615A to 8B837A), matte.
  rubble: {
    top: { texture: { paving: 'gravel' }, color: '#706961', scale: 1.4, relief: 1, gloss: 0.35 },
    sides: { texture: { ground: 'rock' }, color: '#6b645c', scale: 0.6, relief: 1, gloss: 0.4 },
  },
};

const DIFFUSE_CHUNK = /* glsl */ `
uniform vec3 material_diffuse;
uniform sampler2D uRampAlbedo;
uniform sampler2D uRampNormal;
uniform sampler2D uGroundMacro;
uniform vec3 uRampMean;
uniform vec3 uRampColor;
// x: repeats per meter, y: normal strength, z: gloss scale, w: 1 full detail, 0 low.
uniform vec4 uRampTile;
// The water surface beside the ramp.
uniform float uRampLevel;

vec3 dRampNormal;
float dRampRough;

void getAlbedo() {
  vec3 pos = vPositionW;
  vec3 n = normalize(dVertexNormalW);
  float dist = 1.0 / gl_FragCoord.w;
  bool full = uRampTile.w > 0.5;

  // The scan from three sides, blended by the facing; explicit gradients keep every sample
  // well defined.
  vec3 p = pos * uRampTile.x;
  vec3 dx = dFdx(pos) * uRampTile.x;
  vec3 dy = dFdy(pos) * uRampTile.x;
  vec3 blend = pow(abs(n), vec3(4.0));
  blend /= max(blend.x + blend.y + blend.z, 1e-4);
  vec4 tex = textureGrad(uRampAlbedo, p.zy, dx.zy, dy.zy) * blend.x
    + textureGrad(uRampAlbedo, p.xz, dx.xz, dy.xz) * blend.y
    + textureGrad(uRampAlbedo, p.xy, dx.xy, dy.xy) * blend.z;
  vec3 detailNormal = n;
  if (full) {
    vec3 tx = textureGrad(uRampNormal, p.zy, dx.zy, dy.zy).xyz * 2.0 - 1.0;
    vec3 ty = textureGrad(uRampNormal, p.xz, dx.xz, dy.xz).xyz * 2.0 - 1.0;
    vec3 tz = textureGrad(uRampNormal, p.xy, dx.xy, dy.xy).xyz * 2.0 - 1.0;
    // Whiteout style: each side's slope added to the surface normal in its own plane.
    vec3 fromX = vec3(n.x, n.y + tx.y, n.z + tx.x);
    vec3 fromY = vec3(n.x + ty.x, n.y, n.z - ty.y);
    vec3 fromZ = vec3(n.x + tz.x, n.y + tz.y, n.z);
    detailNormal = normalize(fromX * blend.x + fromY * blend.y + fromZ * blend.z);
  }
  vec3 albedo = clamp(tex.rgb / uRampMean, 0.0, 4.0) * uRampColor;
  float rough = tex.a;

  // Weathering over meters and tens of meters, as on the paving.
  vec4 macro = texture2D(uGroundMacro, pos.xz * (1.0 / 23.0) + vec2(0.31, 0.77));
  vec4 fine = texture2D(uGroundMacro, pos.xz * 0.43 + vec2(0.17, 0.53));
  albedo *= mix(0.86, 1.1, macro.r) * mix(0.94, 1.05, fine.g);

  // The water line: a dark, glossy damp band just above it, and under it a darker surface with
  // a film of algae and silt that thickens with the depth.
  float height = pos.y - uRampLevel;
  float ragged = (fine.b - 0.5) * 0.06;
  float damp = 1.0 - smoothstep(0.0, 0.14, height + ragged);
  float under = 1.0 - smoothstep(-0.06, 0.0, height + ragged);
  float silt = smoothstep(0.0, 1.2, -height);
  albedo *= 1.0 - 0.28 * damp;
  vec3 algae = vec3(0.62, 0.7, 0.42) * mix(0.8, 1.1, fine.r);
  albedo = mix(albedo, albedo * algae, under * (0.55 + 0.25 * silt));
  albedo *= 1.0 - 0.2 * silt;
  rough = mix(rough, rough * 0.55, max(damp, under * 0.8));

  dAlbedo = material_diffuse * albedo;
  dRampRough = rough;
  float strength = uRampTile.y * (1.0 - 0.7 * smoothstep(20.0, 90.0, dist));
  dRampNormal = normalize(mix(n, detailNormal, strength));
}
`;

const NORMAL_CHUNK = /* glsl */ `
void getNormal() {
  dNormalW = dRampNormal;
}
`;

const GLOSS_CHUNK = /* glsl */ `
uniform float material_gloss;
void getGlossiness() {
  // The scan's own gloss is the floor; the rain lifts \`material_gloss\` above it.
  dGlossiness = max((1.0 - dRampRough) * uRampTile.z, material_gloss) + 0.0000001;
}
`;

/** The tile size and mean color of a look's scan, from the generated lists. */
export function rampScanOf(look: RampLook): {
  readonly tileMeters: number;
  readonly mean: readonly [number, number, number];
} {
  const info =
    'paving' in look.texture
      ? PAVING_TEXTURES.get(look.texture.paving)
      : GROUND_TEXTURES.get(look.texture.ground);
  if (info === undefined) {
    const mean = linearColor(look.color);
    return { tileMeters: 1, mean: [mean[0], mean[1], mean[2]] };
  }
  return { tileMeters: info.tileMeters, mean: info.mean };
}

/** The uniforms of a look's material that follow the preset. */
export function rampUniforms(look: RampLook, quality: Quality): Record<string, number[]> {
  const scan = rampScanOf(look);
  return {
    uRampMean: [...scan.mean],
    uRampColor: [...linearColor(look.color)],
    uRampTile: [look.scale / scan.tileMeters, look.relief, look.gloss, quality === 'low' ? 0 : 1],
  };
}

function applyUniforms(material: StandardMaterial, look: RampLook, quality: Quality): void {
  for (const [name, value] of Object.entries(rampUniforms(look, quality))) {
    material.setParameter(name, value.length === 1 ? (value[0] ?? 0) : new Float32Array(value));
  }
}

/** Every ramp material made so far, with its look, to give them their scans and the preset. */
const made = new Set<{ readonly material: StandardMaterial; readonly look: RampLook }>();

function build(device: GraphicsDevice, style: RampStyle, part: RampPart): StandardMaterial {
  const look = RAMP_LOOKS[style][part];
  const material = new StandardMaterial();
  material.name = `ramp-${style}-${part}`;
  material.useMetalness = true;
  material.metalness = 0;
  material.diffuse = new Color(1, 1, 1);
  // The dry gloss of `wet-surfaces.ts`: the scan's own gloss sits above it until the rain.
  material.gloss = 0.05;
  const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
  chunks.set('diffusePS', DIFFUSE_CHUNK);
  chunks.set('normalMapPS', NORMAL_CHUNK);
  chunks.set('glossPS', GLOSS_CHUNK);
  // The chunk API these chunks follow (PlayCanvas 2.8 and later).
  material.shaderChunksVersion = '2.8';
  applyUniforms(material, look, useWorldStore.getState().quality);
  material.setParameter('uGroundMacro', groundMacroTexture(device));
  // A mesh instance sets its own water level; far under every surface until it does.
  material.setParameter('uRampLevel', -1000);
  const mean = rampScanOf(look).mean.map(linearToSrgb);
  material.setParameter(
    'uRampAlbedo',
    solidTexture(
      device,
      `${material.name}-stand-in`,
      [mean[0] ?? 0, mean[1] ?? 0, mean[2] ?? 0, 0.8],
      true,
    ),
  );
  material.setParameter(
    'uRampNormal',
    solidTexture(device, `${material.name}-flat`, [0.5, 0.5, 1, 1], false),
  );
  material.update();
  // Wet ramps darken and shine in the rain like the paving.
  registerWetSurface(material, 'paving');
  made.add({ material, look });
  return material;
}

/** The shared material of each style's surface and sides, made once per graphics device. */
export const RAMP_MATERIALS: Readonly<
  Record<RampStyle, Readonly<Record<RampPart, SharedMaterial<StandardMaterial>>>>
> = {
  gravel: {
    top: new SharedMaterial('ramp-gravel-top', (device) => build(device, 'gravel', 'top')),
    sides: new SharedMaterial('ramp-gravel-sides', (device) => build(device, 'gravel', 'sides')),
  },
  concrete: {
    top: new SharedMaterial('ramp-concrete-top', (device) => build(device, 'concrete', 'top')),
    sides: new SharedMaterial('ramp-concrete-sides', (device) =>
      build(device, 'concrete', 'sides'),
    ),
  },
  rubble: {
    top: new SharedMaterial('ramp-rubble-top', (device) => build(device, 'rubble', 'top')),
    sides: new SharedMaterial('ramp-rubble-sides', (device) => build(device, 'rubble', 'sides')),
  },
};

const attached = new WeakSet<AppBase>();

/**
 * Gives the ramp materials of `app`'s device their scans once they load (the paving sets and
 * the terrain layers, each loaded once per application). Safe to call from every location.
 */
export function attachRampTextures(app: AppBase): void {
  if (attached.has(app)) return;
  attached.add(app);
  const device = app.graphicsDevice;
  void Promise.all([loadPavingTextures(app), loadGroundTextures(app)]).then(([paving, ground]) => {
    for (const [style, parts] of Object.entries(RAMP_LOOKS) as [
      RampStyle,
      Record<RampPart, RampLook>,
    ][]) {
      for (const part of RAMP_PARTS) {
        const look = parts[part];
        const set =
          'paving' in look.texture
            ? paving.get(look.texture.paving)
            : ground.get(look.texture.ground);
        if (set === undefined) continue;
        const material = RAMP_MATERIALS[style][part].get(device);
        material.setParameter('uRampAlbedo', set.albedo);
        material.setParameter('uRampNormal', set.normal);
      }
    }
  });
}

// The low preset draws the scans without their normal maps.
useWorldStore.subscribe((state, previous) => {
  if (state.quality === previous.quality) return;
  for (const { material, look } of made) applyUniforms(material, look, state.quality);
});
