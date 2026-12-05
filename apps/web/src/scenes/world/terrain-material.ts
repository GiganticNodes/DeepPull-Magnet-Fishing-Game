import {
  ADDRESS_REPEAT,
  FILTER_LINEAR,
  FILTER_LINEAR_MIPMAP_LINEAR,
  PIXELFORMAT_RGBA8,
  PIXELFORMAT_SRGBA8,
  SHADERLANGUAGE_GLSL,
  Texture,
  type AppBase,
  type StandardMaterial,
  type GraphicsDevice,
} from 'playcanvas';

import {
  GROUND_LAYERS,
  GROUND_TEXTURES,
  loadGroundTextures,
  type GroundLayer,
} from '../../assets/ground-textures.ts';
import { linearToSrgb } from '../../engine/math/color.ts';
import { MACRO_SIZE, macroNoiseData } from '../../systems/terrain/ground-macro.ts';
import { LAYER_GLSL } from '../../systems/terrain/ground-shading.ts';

/**
 * The material of the region's ground (ADR 0007 points 2 and 8): smooth shading, and three
 * tiling texture sets (meadow grass, soil, rock) splatted by slope, height, and the soil hint of
 * the banks (`ground-shading.ts`), over the biome tint the terrain chunks carry in their vertex
 * colors. Each albedo is divided by its mean color, so the scans bring their detail (blades,
 * clods, cracks) while the tint keeps the biome's color; the roughness rides in the albedo's
 * alpha. Against the repeat: the grass is sampled at two scales turned against each other, the
 * far one taking over with distance, and a tiling macro noise (`ground-macro.ts`) lays lush and
 * dry patches and a few wildflower specks over the meadows. Rock is mapped from three sides
 * (triplanar), so steep slopes never stretch. The detail normals fade with distance.
 *
 * The material keeps the uniforms `wet-surfaces.ts` moves (`material_diffuse` darkens the
 * ground, `material_gloss` raises its sheen in the rain): the gloss of the scans is the floor,
 * the wet gloss lifts it. Until the textures load, flat stand-ins of their mean colors draw the
 * tint alone.
 */

/** The look of the splat: macro patch strength, flower amount, normal strength, dry gloss scale. */
export const GROUND_LOOK = {
  macro: 1,
  flowers: 1,
  normal: 1,
  gloss: 0.55,
} as const;

/** Repeats of the far grass sample per repeat of the near one, and their turn in radians. */
const FAR_SCALE = 0.27;

const DIFFUSE_CHUNK = /* glsl */ `
uniform vec3 material_diffuse;
uniform sampler2D uGrassAlbedo;
uniform sampler2D uGrassNormal;
uniform sampler2D uSoilAlbedo;
uniform sampler2D uSoilNormal;
uniform sampler2D uRockAlbedo;
uniform sampler2D uRockNormal;
uniform sampler2D uGroundMacro;
uniform vec3 uGroundTiles;
uniform vec3 uGrassMean;
uniform vec3 uSoilMean;
uniform vec3 uRockMean;
uniform vec4 uGroundLook;
// Development only: 1 draws the old untextured, faceted ground for before and after shots.
uniform float uGroundFlat;

${LAYER_GLSL}

vec3 dGroundNormal;
float dGroundRough;

// The vertex tint (rgb) and soil hint (a). PlayCanvas declares the varying only for a mesh with
// vertex colors, so a mesh without them (or a pass that leaves them out) gets plain grass.
vec4 groundVertexColor() {
  #ifdef STD_DIFFUSE_VERTEX
  return vVertexColor;
  #else
  return vec4(0.3, 0.36, 0.16, 0.0);
  #endif
}

vec2 groundTurn(vec2 p, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

// The slope of a tangent space normal (OpenGL convention: green points up the image, and the
// image runs down along +v) sampled with uv = turn(angle) * world xz, as a world xz slope.
vec2 groundSlope(vec3 tangentNormal, float angle) {
  return groundTurn(vec2(tangentNormal.x, -tangentNormal.y), -angle);
}

void getAlbedo() {
  vec3 pos = vPositionW;
  vec3 n = normalize(dVertexNormalW);
  float dist = 1.0 / gl_FragCoord.w;
  vec4 vertexColor = groundVertexColor();
  vec3 w = groundLayers(1.0 - n.y, pos.y, vertexColor.a);

  vec4 macro = texture2D(uGroundMacro, pos.xz * (1.0 / 170.0));
  vec4 macroNear = texture2D(uGroundMacro, pos.xz * (1.0 / 41.0) + vec2(0.31, 0.67));

  // Grass: a near and a far sample turned against each other; the far one takes over with
  // distance and in patches, so neither repeat lines up into a grid.
  float turnNear = 0.0;
  float turnFar = 0.9;
  vec2 uvNear = pos.xz * uGroundTiles.x;
  vec2 uvFar = groundTurn(pos.xz, turnFar) * (uGroundTiles.x * ${FAR_SCALE.toFixed(3)});
  float farShare = mix(0.3, 0.85, smoothstep(10.0, 70.0, dist));
  farShare = clamp(farShare + (macroNear.b - 0.5) * 0.35, 0.0, 1.0);
  vec4 grass = mix(texture2D(uGrassAlbedo, uvNear), texture2D(uGrassAlbedo, uvFar), farShare);
  vec2 slopeGrass = mix(
    groundSlope(texture2D(uGrassNormal, uvNear).xyz * 2.0 - 1.0, turnNear),
    groundSlope(texture2D(uGrassNormal, uvFar).xyz * 2.0 - 1.0, turnFar),
    farShare);

  float turnSoil = 0.4;
  vec2 uvSoil = groundTurn(pos.xz, turnSoil) * uGroundTiles.y;
  vec4 soil = texture2D(uSoilAlbedo, uvSoil);
  vec2 slopeSoil = groundSlope(texture2D(uSoilNormal, uvSoil).xyz * 2.0 - 1.0, turnSoil);

  // Rock from three sides, only where there is rock; explicit gradients keep the samples
  // inside the branch well defined.
  vec4 rock = vec4(uRockMean, 0.8);
  vec3 rockNormal = n;
  if (w.z > 0.002) {
    vec3 dx = dFdx(pos) * uGroundTiles.z;
    vec3 dy = dFdy(pos) * uGroundTiles.z;
    vec3 blend = pow(abs(n), vec3(4.0));
    blend /= max(blend.x + blend.y + blend.z, 1e-4);
    vec3 p = pos * uGroundTiles.z;
    rock = textureGrad(uRockAlbedo, p.zy, dx.zy, dy.zy) * blend.x
      + textureGrad(uRockAlbedo, p.xz, dx.xz, dy.xz) * blend.y
      + textureGrad(uRockAlbedo, p.xy, dx.xy, dy.xy) * blend.z;
    vec3 tx = textureGrad(uRockNormal, p.zy, dx.zy, dy.zy).xyz * 2.0 - 1.0;
    vec3 ty = textureGrad(uRockNormal, p.xz, dx.xz, dy.xz).xyz * 2.0 - 1.0;
    vec3 tz = textureGrad(uRockNormal, p.xy, dx.xy, dy.xy).xyz * 2.0 - 1.0;
    // Whiteout style: each side's slope added to the surface normal in its own plane.
    vec3 fromX = vec3(n.x, n.y + tx.y, n.z + tx.x);
    vec3 fromY = vec3(n.x + ty.x, n.y, n.z - ty.y);
    vec3 fromZ = vec3(n.x + tz.x, n.y + tz.y, n.z);
    rockNormal = normalize(fromX * blend.x + fromY * blend.y + fromZ * blend.z);
  }

  // Detail: each scan divided by its mean, so the tint keeps the color.
  vec3 detail = clamp(grass.rgb / uGrassMean, 0.0, 4.0) * w.x
    + clamp(soil.rgb / uSoilMean, 0.0, 4.0) * w.y
    + clamp(rock.rgb / uRockMean, 0.0, 4.0) * w.z;

  // Lush and dry patches over the grass, and a slow wave of light and shade.
  vec3 tint = vertexColor.rgb;
  vec3 patchTint = mix(vec3(0.9, 1.0, 0.88), vec3(1.1, 1.04, 0.84), smoothstep(0.3, 0.75, macro.g));
  patchTint *= mix(0.9, 1.07, macro.r) * mix(0.95, 1.04, macroNear.r);
  tint *= mix(vec3(1.0), patchTint, uGroundLook.x * w.x);

  // Wildflower specks in a few meadow patches, fading out where they get too small to see.
  float field = smoothstep(0.62, 0.82, macroNear.g) * smoothstep(0.35, 0.6, macro.b) * w.x;
  vec4 fine = texture2D(uGroundMacro, pos.xz * 0.85);
  float speck = smoothstep(0.8, 0.9, fine.a) * field * uGroundLook.y * (1.0 - smoothstep(18.0, 45.0, dist));
  vec3 flower = mix(vec3(0.85, 0.72, 0.18), vec3(0.82, 0.8, 0.74), step(0.5, fine.b));
  flower = mix(flower, vec3(0.42, 0.3, 0.62), step(0.78, fine.r));
  vec3 albedo = mix(tint * detail, flower, speck * 0.85);

  dAlbedo = material_diffuse * albedo;
  dGroundRough = grass.a * w.x + soil.a * w.y + rock.a * w.z;

  // The detail normal, fading with distance so far slopes do not sparkle.
  float strength = uGroundLook.z * (1.0 - 0.75 * smoothstep(25.0, 140.0, dist));
  vec2 slope = (slopeGrass * 0.8 * w.x + slopeSoil * w.y) * strength;
  vec3 planar = normalize(vec3(n.x + slope.x, n.y, n.z + slope.y));
  dGroundNormal = normalize(mix(planar, rockNormal, w.z * strength));
  if (uGroundFlat > 0.5) {
    dAlbedo = material_diffuse * vertexColor.rgb;
    dGroundNormal = normalize(cross(dFdx(pos), dFdy(pos)));
    dGroundRough = 1.0;
  }
}
`;

const NORMAL_CHUNK = /* glsl */ `
void getNormal() {
  dNormalW = dGroundNormal;
}
`;

const GLOSS_CHUNK = /* glsl */ `
uniform float material_gloss;
void getGlossiness() {
  // The scans' own gloss is the floor; the rain lifts \`material_gloss\` above it.
  dGlossiness = max((1.0 - dGroundRough) * uGroundLook.w, material_gloss) + 0.0000001;
}
`;

/** The uniform names of each layer's textures and mean. */
const LAYER_UNIFORMS: Readonly<
  Record<GroundLayer, { albedo: string; normal: string; mean: string }>
> = {
  grass: { albedo: 'uGrassAlbedo', normal: 'uGrassNormal', mean: 'uGrassMean' },
  soil: { albedo: 'uSoilAlbedo', normal: 'uSoilNormal', mean: 'uSoilMean' },
  rock: { albedo: 'uRockAlbedo', normal: 'uRockNormal', mean: 'uRockMean' },
};

/** Fallback tile sizes and means, should the generated list lack a layer. */
const FALLBACK: Readonly<Record<GroundLayer, { tile: number; mean: [number, number, number] }>> = {
  grass: { tile: 2.2, mean: [0.13, 0.16, 0.035] },
  soil: { tile: 2.6, mean: [0.2, 0.125, 0.06] },
  rock: { tile: 4, mean: [0.084, 0.078, 0.066] },
};

function infoOf(layer: GroundLayer): { tile: number; mean: readonly [number, number, number] } {
  const info = GROUND_TEXTURES.get(layer);
  return info === undefined ? FALLBACK[layer] : { tile: info.tileMeters, mean: info.mean };
}

/** A tiling one texel texture: the stand-in of a layer until its scan loads. */
function solidTexture(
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
  const pixels = texture.lock();
  pixels.set(rgba.map((value) => Math.round(value * 255)));
  texture.unlock();
  return texture;
}

const macros = new WeakMap<GraphicsDevice, Texture>();

/** The macro variation texture of a device, shared by the ground and the grass blades. */
export function groundMacroTexture(device: GraphicsDevice): Texture {
  const known = macros.get(device);
  if (known !== undefined) return known;
  const texture = new Texture(device, {
    name: 'ground-macro',
    width: MACRO_SIZE,
    height: MACRO_SIZE,
    format: PIXELFORMAT_RGBA8,
    mipmaps: true,
    minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
    magFilter: FILTER_LINEAR,
    addressU: ADDRESS_REPEAT,
    addressV: ADDRESS_REPEAT,
  });
  texture.lock().set(macroNoiseData(MACRO_SIZE));
  texture.unlock();
  macros.set(device, texture);
  return texture;
}

/**
 * Turns `material` (a StandardMaterial with vertex colors) into the ground splat: its shader
 * chunks, the stand-in textures, and the uniforms. Call before cloning it.
 */
export function makeGroundMaterial(device: GraphicsDevice, material: StandardMaterial): void {
  material.diffuseVertexColor = true;
  material.flatShading = false;
  material.useMetalness = true;
  material.metalness = 0;
  // The dry gloss of `wet-surfaces.ts`: the scans' own gloss sits above it until the rain.
  material.gloss = 0.05;
  const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
  chunks.set('diffusePS', DIFFUSE_CHUNK);
  chunks.set('normalMapPS', NORMAL_CHUNK);
  chunks.set('glossPS', GLOSS_CHUNK);
  // The chunk API these chunks follow (PlayCanvas 2.8 and later).
  material.shaderChunksVersion = '2.8';
  const tiles = GROUND_LAYERS.map((layer) => 1 / infoOf(layer).tile);
  material.setParameter('uGroundTiles', new Float32Array(tiles));
  material.setParameter(
    'uGroundLook',
    new Float32Array([
      GROUND_LOOK.macro,
      GROUND_LOOK.flowers,
      GROUND_LOOK.normal,
      GROUND_LOOK.gloss,
    ]),
  );
  material.setParameter('uGroundMacro', groundMacroTexture(device));
  material.setParameter('uGroundFlat', 0);
  for (const layer of GROUND_LAYERS) {
    const { mean } = infoOf(layer);
    const names = LAYER_UNIFORMS[layer];
    material.setParameter(names.mean, new Float32Array(mean));
    const srgbMean = mean.map(linearToSrgb);
    material.setParameter(
      names.albedo,
      solidTexture(
        device,
        `${layer}-stand-in`,
        [srgbMean[0] ?? 0, srgbMean[1] ?? 0, srgbMean[2] ?? 0, 0.85],
        true,
      ),
    );
    material.setParameter(
      names.normal,
      solidTexture(device, `${layer}-flat`, [0.5, 0.5, 1, 1], false),
    );
  }
  material.update();
}

/** Gives the ground material its scans once they load. */
export function loadGroundLayers(app: AppBase, material: StandardMaterial): void {
  void loadGroundTextures(app).then((layers) => {
    for (const [layer, loaded] of layers) {
      const names = LAYER_UNIFORMS[layer];
      material.setParameter(names.albedo, loaded.albedo);
      material.setParameter(names.normal, loaded.normal);
    }
  });
}

/**
 * Development switches for before and after checks: `window.deepPullGround.flat(true)` draws
 * the old untextured, faceted ground, `.grass(false)` hides the blades.
 */
export function exposeGroundDebug(
  material: StandardMaterial,
  grass: { readonly root: { enabled: boolean } },
): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return;
  (window as unknown as Record<string, unknown>).deepPullGround = {
    flat: (on: boolean) => {
      material.setParameter('uGroundFlat', on ? 1 : 0);
      return on;
    },
    grass: (on: boolean) => {
      grass.root.enabled = on;
      return on;
    },
  };
}
