import {
  SHADERLANGUAGE_GLSL,
  ShaderChunks,
  type BoundingBox,
  type GraphicsDevice,
  type Material,
} from 'playcanvas';

import { FOLIAGE_LOOKS, type FoliageKind } from '../../systems/foliage/foliage-kinds.ts';
import { MAX_CONTACTS, type FoliagePush } from '../../systems/foliage/foliage-push.ts';

/**
 * The bend of soft plants (presentation only): a copy of a plant's material whose vertex shader
 * moves every vertex of the plant away from the contacts of `FoliagePush` (the player, the
 * vehicle, the nearest animals, and the trails they leave), weighted by the vertex's height in
 * the plant (the base stays, the top moves most), and sways it gently in a breeze.
 *
 * The bend sits in PlayCanvas's `transformVS` chunk, right after the world position of a vertex
 * is made, so every pass of the material bends alike: the solid cutout and blend passes of
 * `blend-passes.ts` (clones of this material keep its chunks), the shadow pass, and the distance
 * test of the scatter's bands (`instancing.ts`, which replaces `transformCoreVS`, another chunk).
 * The contacts are global uniforms of the device, set once per frame (`applyFoliageUniforms`);
 * each plant's material carries only its own shape. Instances stay where the instancing and the
 * level switches put them: only their vertices move.
 */

/**
 * How a leaf finds its way out: its direction from a contact is taken from a point this far from
 * the vertex toward the plant's stem, so a leaf card moves as one piece and the plant still
 * parts around a body.
 */
const ROOT_SHARE = 0.55;
/** A contact pushes leaves out to this far beyond its own radius, in meters. */
const PUSH_BEYOND = 0.15;
/** How the bend grows with height in the plant: the base stays, the top moves most. */
const HEIGHT_CURVE = 1.1;
/** A bent stem comes down at most this share of its height. */
const MAX_DROP = 0.35;

/** The contacts and the breeze, shared by every plant. The shape is per material. */
const UNIFORMS = /* glsl */ `
#define ROOT_SHARE ${ROOT_SHARE.toFixed(3)}
#define PUSH_BEYOND ${PUSH_BEYOND.toFixed(3)}
#define HEIGHT_CURVE ${HEIGHT_CURVE.toFixed(3)}
#define MAX_DROP ${MAX_DROP.toFixed(3)}
uniform vec4 uFoliageContact[${MAX_CONTACTS}];
uniform vec4 uFoliageMotion[${MAX_CONTACTS}];
uniform float uFoliageCount;
uniform vec4 uFoliageReach;
uniform vec4 uFoliageWind;
uniform vec4 uFoliageShape;

vec3 foliageBend(vec3 posW, vec3 localPos, mat4 model) {
  // How high the vertex stands in the plant: 0 at the base, 1 at the top.
  float rise = max(localPos.y - uFoliageShape.x, 0.0);
  float share = clamp(rise / uFoliageShape.y, 0.0, 1.0);
  if (share <= 0.0) return posW;
  float scaleY = length(model[1].xyz);
  float height = uFoliageShape.y * scaleY;
  float riseW = rise * scaleY;
  vec3 root = model[3].xyz;

  // The breeze: two slow waves out of step, a phase per plant.
  float phase = dot(root.xz, vec2(0.37, 0.61));
  float gust = sin(uFoliageWind.w * 1.3 + phase) * 0.65 + sin(uFoliageWind.w * 2.7 + phase * 1.7) * 0.35;
  vec2 offset = uFoliageWind.xy * (uFoliageWind.z * uFoliageShape.w * height * gust);

  // The contacts: only around them, and only for the plants within their height.
  vec2 fromReach = posW.xz - uFoliageReach.xy;
  if (dot(fromReach, fromReach) < uFoliageReach.z * uFoliageReach.z) {
    // Between the vertex and the plant's stem: the leaves part around a body, yet the plant
    // still leans as a whole.
    vec2 at = mix(posW.xz, root.xz, ROOT_SHARE);
    vec2 push = vec2(0.0);
    for (int i = 0; i < ${MAX_CONTACTS}; i++) {
      if (float(i) >= uFoliageCount) break;
      vec4 contact = uFoliageContact[i];
      vec4 motion = uFoliageMotion[i];
      if (root.y > motion.w || root.y + height < motion.z - 0.5) continue;
      vec2 away = at - contact.xy;
      float gap = length(away);
      float near = 1.0 - smoothstep(contact.z * 0.35, contact.z + 0.35, gap);
      vec2 aside = gap > 1e-3 ? away / gap : vec2(0.0);
      vec2 way = aside + motion.xy;
      float wayLength = length(way);
      way = wayLength > 1e-3 ? way / wayLength : vec2(0.0);
      push += way * (near * contact.w * (contact.z + PUSH_BEYOND));
    }
    float most = uFoliageShape.z * height;
    float pushed = length(push);
    if (pushed > most) push *= most / pushed;
    offset += push;
  }

  // Base fixed, top moves most; a bent stem keeps its length, so its top comes down.
  offset *= pow(share, HEIGHT_CURVE);
  posW.xz += offset;
  posW.y -= min(dot(offset, offset) / (2.0 * max(riseW, 0.05)), riseW * MAX_DROP);
  return posW;
}
`;

/**
 * The bend as a vertex shader function, `foliageBend(posW, localPos, modelMatrix)`, with its
 * uniforms: for other plant shaders that bend the same way (the grass blades of
 * `grass-field.ts`). Their material sets its own `uFoliageShape`.
 */
export const FOLIAGE_BEND_GLSL = UNIFORMS;

/** A vertex of a plant, for `bendOf`: where it is and where its plant stands. */
export interface PlantVertex {
  /** World position of the vertex before the bend. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Its height in the plant's own frame. */
  readonly localY: number;
  /** The plant's root (the instance's origin) and its vertical scale. */
  readonly rootX: number;
  readonly rootY: number;
  readonly rootZ: number;
  readonly scaleY: number;
}

/**
 * The push a vertex gets from the contacts, without the breeze: the shader's sum, for the tests.
 * Returns the moved world position as [x, y, z].
 */
export function bendOf(
  vertex: PlantVertex,
  push: FoliagePush,
  shape: PlantShape,
  bend: number,
): [number, number, number] {
  const rise = Math.max(vertex.localY - shape.base, 0);
  const share = Math.min(1, Math.max(0, rise / shape.height));
  if (share <= 0) return [vertex.x, vertex.y, vertex.z];
  const height = shape.height * vertex.scaleY;
  const riseW = rise * vertex.scaleY;
  let offX = 0;
  let offZ = 0;
  const [cx, cz, reach] = push.reach;
  if ((vertex.x - (cx ?? 0)) ** 2 + (vertex.z - (cz ?? 0)) ** 2 < (reach ?? 0) ** 2) {
    const atX = vertex.x + (vertex.rootX - vertex.x) * ROOT_SHARE;
    const atZ = vertex.z + (vertex.rootZ - vertex.z) * ROOT_SHARE;
    for (let i = 0; i < push.count; i += 1) {
      const at = i * 4;
      const [x, z, radius, amplitude] = push.shape.subarray(at, at + 4);
      const [leanX, leanZ, bottom, top] = push.motion.subarray(at, at + 4);
      if (vertex.rootY > (top ?? 0) || vertex.rootY + height < (bottom ?? 0) - 0.5) continue;
      const awayX = atX - (x ?? 0);
      const awayZ = atZ - (z ?? 0);
      const gap = Math.hypot(awayX, awayZ);
      const r = radius ?? 0;
      const t = Math.min(1, Math.max(0, (gap - r * 0.35) / (r + 0.35 - r * 0.35)));
      const near = 1 - t * t * (3 - 2 * t);
      let wayX = (gap > 1e-3 ? awayX / gap : 0) + (leanX ?? 0);
      let wayZ = (gap > 1e-3 ? awayZ / gap : 0) + (leanZ ?? 0);
      const wayLength = Math.hypot(wayX, wayZ);
      wayX = wayLength > 1e-3 ? wayX / wayLength : 0;
      wayZ = wayLength > 1e-3 ? wayZ / wayLength : 0;
      const strength = near * (amplitude ?? 0) * (r + PUSH_BEYOND);
      offX += wayX * strength;
      offZ += wayZ * strength;
    }
    const most = bend * height;
    const pushed = Math.hypot(offX, offZ);
    if (pushed > most) {
      offX *= most / pushed;
      offZ *= most / pushed;
    }
  }
  const weight = share ** HEIGHT_CURVE;
  offX *= weight;
  offZ *= weight;
  const drop = Math.min(
    (offX * offX + offZ * offZ) / (2 * Math.max(riseW, 0.05)),
    riseW * MAX_DROP,
  );
  return [vertex.x + offX, vertex.y - drop, vertex.z + offZ];
}

/** Where the bend goes: right after `evalWorldPosition` of `transformVS` makes the position. */
const WORLD_POSITION = 'vec4 posW = modelMatrix * vec4(localPos, 1.0);';

/**
 * PlayCanvas's `transformVS` with the bend after the world position. Throws when the engine's
 * chunk no longer has that line, so an engine upgrade cannot silently leave the plants stiff.
 */
export function foliageChunk(device: GraphicsDevice): string {
  const transform = ShaderChunks.get(device, SHADERLANGUAGE_GLSL).get('transformVS') as
    string | undefined;
  if (transform?.split(WORLD_POSITION).length !== 2) {
    throw new Error('transformVS of this PlayCanvas has no single world position line.');
  }
  return (
    UNIFORMS +
    transform.replace(
      WORLD_POSITION,
      `${WORLD_POSITION}\n\tposW.xyz = foliageBend(posW.xyz, localPos, modelMatrix);`,
    )
  );
}

/** The model-space shape of a plant: where its base is and how tall it stands. */
export interface PlantShape {
  readonly base: number;
  readonly height: number;
}

/** The shape of a plant from the bounds of its mesh (in its own frame). */
export function plantShapeOf(aabb: BoundingBox): PlantShape {
  const base = aabb.center.y - aabb.halfExtents.y;
  return { base, height: Math.max(0.05, aabb.halfExtents.y * 2) };
}

/** One bent copy per source material, kind, and shape: shared by every batch that draws it. */
const copies = new WeakMap<Material, Map<string, Material>>();
/** The devices whose global foliage uniforms have their resting values. */
const readied = new WeakSet<GraphicsDevice>();

// The global values, shared by reference: `applyFoliageUniforms` writes into them.
const CONTACTS = new Float32Array(MAX_CONTACTS * 4);
const MOTIONS = new Float32Array(MAX_CONTACTS * 4);
const REACH = new Float32Array(4);
const WIND = new Float32Array(4);

function ready(device: GraphicsDevice): void {
  if (readied.has(device)) return;
  readied.add(device);
  const { scope } = device;
  scope.resolve('uFoliageContact[0]').setValue(CONTACTS);
  scope.resolve('uFoliageMotion[0]').setValue(MOTIONS);
  scope.resolve('uFoliageCount').setValue(0);
  scope.resolve('uFoliageReach').setValue(REACH);
  scope.resolve('uFoliageWind').setValue(WIND);
}

/**
 * A copy of `base` that bends as a plant of `kind` with `shape` does. Copies are cached per
 * source, kind, and shape, and live as long as their source material.
 */
export function foliageMaterial(
  device: GraphicsDevice,
  base: Material,
  kind: FoliageKind,
  shape: PlantShape,
): Material {
  ready(device);
  let byKey = copies.get(base);
  if (byKey === undefined) {
    byKey = new Map();
    copies.set(base, byKey);
  }
  const key = `${kind}:${shape.base.toFixed(3)}:${shape.height.toFixed(3)}`;
  const known = byKey.get(key);
  if (known !== undefined) return known;
  const look = FOLIAGE_LOOKS[kind];
  const material = base.clone();
  material.name = `${base.name}#foliage`;
  material.getShaderChunks(SHADERLANGUAGE_GLSL).set('transformVS', foliageChunk(device));
  // The chunk API these chunks follow (PlayCanvas 2.8 and later).
  material.shaderChunksVersion = '2.8';
  material.setParameter(
    'uFoliageShape',
    new Float32Array([shape.base, shape.height, look.bend, look.breeze]),
  );
  material.update();
  byKey.set(key, material);
  return material;
}

/** True for a material made by `foliageMaterial`. */
export function isFoliageMaterial(material: Material): boolean {
  return material.name.endsWith('#foliage');
}

/** The breeze: its direction on the ground and its strength (0 still, 1 the full sway). */
export interface Breeze {
  readonly x: number;
  readonly z: number;
  readonly strength: number;
}

/** Sets the contacts and the breeze every plant of `device` bends by this frame. */
export function applyFoliageUniforms(
  device: GraphicsDevice,
  push: FoliagePush,
  breeze: Breeze,
  seconds: number,
): void {
  ready(device);
  CONTACTS.set(push.shape);
  MOTIONS.set(push.motion);
  REACH.set(push.reach);
  const length = Math.hypot(breeze.x, breeze.z);
  WIND[0] = length > 0 ? breeze.x / length : 0;
  WIND[1] = length > 0 ? breeze.z / length : 0;
  WIND[2] = breeze.strength;
  // Wrapped, so the waves keep their precision over a long session.
  WIND[3] = seconds % 3600;
  const { scope } = device;
  // The arrays are set again: a uniform array is uploaded only when its value is set.
  scope.resolve('uFoliageContact[0]').setValue(CONTACTS);
  scope.resolve('uFoliageMotion[0]').setValue(MOTIONS);
  scope.resolve('uFoliageCount').setValue(push.count);
  scope.resolve('uFoliageReach').setValue(REACH);
  scope.resolve('uFoliageWind').setValue(WIND);
}
