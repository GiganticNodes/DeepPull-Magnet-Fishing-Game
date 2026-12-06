import {
  Mat4,
  Mesh,
  SEMANTIC_BLENDINDICES,
  SEMANTIC_BLENDWEIGHT,
  SEMANTIC_COLOR,
  SEMANTIC_NORMAL,
  SEMANTIC_POSITION,
  SEMANTIC_TANGENT,
  SEMANTIC_TEXCOORD0,
  type Entity,
  type GraphicsDevice,
  type Material,
  type MeshInstance,
  type Quat,
} from 'playcanvas';

import { modelTracks, type LoadedModel } from '../../assets/loaders.ts';
import { floatStream, levelOf } from '../../assets/model-levels.ts';
import { seatSlide, type SeatReach, type SeatedBody } from '../../systems/traffic/occupants.ts';
import { ModelAnimator } from '../characters/model-animator.ts';
import {
  BONE_PREFIX,
  applyBoneRotations,
  boneRotations,
  handDirection,
  reachArm,
  type Point,
} from '../characters/seated-pose.ts';

/**
 * A character model seated, baked into plain meshes the traffic draws instanced (presentation
 * only). The rig is posed once, on the CPU: the player's `drive` clip (the only seated clip of
 * the shared rig) gives every bone its rotation (`seated-pose.ts`), the arms reach for the
 * seat's wheel or lap, and the skinned vertices are moved by the posed joints the way the GPU
 * skins them. What lies well below the hip (shins and feet, hidden in the footwell) is left
 * out. The meshes are in the frame of the seated hip joint (the origin), at scale 1.
 */

/** The clip of the shared rig that seats a person at a wheel. */
export const DRIVE_CLIP = 'drive';
/** Triangles whose corners all lie this far under the hip are dropped, in meters. */
export const FOOTWELL_CUT = 0.16;
/** From the knuckles that hold the rim back to the wrist, along the hand, in meters. */
export const PALM_LENGTH = 0.08;
/** The levels of a character drawn in a car: the second (near) and the third (far). */
export const SEATED_LEVELS = [1, 2] as const;

/** One level of a seated person: its mesh in the hip's frame and the character's material. */
export interface SeatedPart {
  readonly mesh: Mesh;
  readonly material: Material;
}

export interface SeatedFigure extends SeatedBody {
  /** The parts of each level, nearer first (`SEATED_LEVELS`). */
  readonly levels: readonly (readonly SeatedPart[])[];
  /**
   * How far forward the seat slid for arms too short for the rim, in meters at scale 1
   * (`seatSlide`); 0 for a passenger and for every driver who reaches.
   */
  readonly slide: number;
}

/**
 * The bone rotations of the `drive` clip, read off a posed copy of the player's model, or
 * undefined when the model has no such clip.
 */
export function drivePose(player: LoadedModel): ReadonlyMap<string, Quat> | undefined {
  const root = player.instantiateRenderEntity();
  const animator = new ModelAnimator(root, modelTracks(player));
  try {
    if (animator.play(DRIVE_CLIP, { speed: 0 }) === undefined) return undefined;
    animator.update(0);
    return boneRotations(root);
  } finally {
    animator.destroy();
    root.destroy();
  }
}

/** A skinned mesh instance of a placed model, with its mesh and material. */
interface SkinnedSource {
  readonly instance: MeshInstance;
  readonly mesh: Mesh;
  readonly material: Material;
}

/** The skinned mesh instances of a placed model by level, as `levelOf` reads the node names. */
function skinnedByLevel(root: Entity): Map<number, SkinnedSource[]> {
  const byLevel = new Map<number, SkinnedSource[]>();
  for (const render of root.findComponents('render')) {
    const level = levelOf(render.entity) ?? 0;
    for (const instance of render.meshInstances) {
      const { mesh, material } = instance;
      // Typed non null, but a destroyed or bare instance can lack either.
      if (instance.skinInstance === null || mesh === null || material === null) continue;
      if (mesh.skin === null) continue;
      const list = byLevel.get(level) ?? [];
      list.push({ instance, mesh, material });
      byLevel.set(level, list);
    }
  }
  return byLevel;
}

/** The skinning matrix of every joint of a mesh instance: joint pose times inverse bind. */
function jointMatrices({ instance, mesh }: SkinnedSource): Float32Array[] {
  const skin = mesh.skin;
  const bones = instance.skinInstance?.bones ?? [];
  const matrix = new Mat4();
  return bones.map((bone, index) => {
    const inverse = skin?.inverseBindPose[index];
    matrix.copy(bone.getWorldTransform());
    if (inverse !== undefined) matrix.mul(inverse);
    return Float32Array.from(matrix.data);
  });
}

/** Weighted sum of the joints' transforms of one vertex applied to (x, y, z, w). */
function skinVertex(
  joints: readonly Float32Array[],
  indices: Float32Array,
  weights: Float32Array,
  at: number,
  x: number,
  y: number,
  z: number,
  w: number,
  out: Float32Array,
  offset: number,
): void {
  let rx = 0;
  let ry = 0;
  let rz = 0;
  for (let k = 0; k < 4; k += 1) {
    const weight = weights[at + k] ?? 0;
    if (weight === 0) continue;
    const m = joints[indices[at + k] ?? 0];
    if (m === undefined) continue;
    rx += weight * ((m[0] ?? 0) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z + (m[12] ?? 0) * w);
    ry += weight * ((m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z + (m[13] ?? 0) * w);
    rz += weight * ((m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 0) * z + (m[14] ?? 0) * w);
  }
  out[offset] = rx;
  out[offset + 1] = ry;
  out[offset + 2] = rz;
}

/** The posed positions of a skinned mesh instance, relative to `hip`. */
function posedPositions(source: SkinnedSource, hip: Point): Float32Array | undefined {
  const { mesh } = source;
  const positions = floatStream(mesh, SEMANTIC_POSITION);
  const indices = floatStream(mesh, SEMANTIC_BLENDINDICES);
  const weights = floatStream(mesh, SEMANTIC_BLENDWEIGHT);
  if (positions === undefined || indices === undefined || weights === undefined) return undefined;
  const joints = jointMatrices(source);
  const count = positions.data.length / positions.components;
  const out = new Float32Array(count * 3);
  for (let vertex = 0; vertex < count; vertex += 1) {
    const at = vertex * positions.components;
    skinVertex(
      joints,
      indices.data,
      weights.data,
      vertex * indices.components,
      positions.data[at] ?? 0,
      positions.data[at + 1] ?? 0,
      positions.data[at + 2] ?? 0,
      1,
      out,
      vertex * 3,
    );
    out[vertex * 3] = (out[vertex * 3] ?? 0) - hip.x;
    out[vertex * 3 + 1] = (out[vertex * 3 + 1] ?? 0) - hip.y;
    out[vertex * 3 + 2] = (out[vertex * 3 + 2] ?? 0) - hip.z;
  }
  return out;
}

/** The highest posed point of a level's meshes above the hip. */
function crownOf(sources: readonly SkinnedSource[], hip: Point): number {
  let top = 0;
  for (const source of sources) {
    const posed = posedPositions(source, hip);
    if (posed === undefined) continue;
    for (let at = 1; at < posed.length; at += 3) top = Math.max(top, posed[at] ?? 0);
  }
  return top;
}

/** A posed copy of one skinned mesh instance, its footwell triangles left out. */
function posedMesh(device: GraphicsDevice, skinned: SkinnedSource, hip: Point): Mesh | undefined {
  const source = skinned.mesh;
  const positions = posedPositions(skinned, hip);
  const indices = floatStream(source, SEMANTIC_BLENDINDICES);
  const weights = floatStream(source, SEMANTIC_BLENDWEIGHT);
  if (positions === undefined || indices === undefined || weights === undefined) return undefined;
  const joints = jointMatrices(skinned);
  const mesh = new Mesh(device);
  mesh.setPositions(positions);
  // Directions turn with the joints and lose their translation (w = 0).
  for (const semantic of [SEMANTIC_NORMAL, SEMANTIC_TANGENT] as const) {
    const stream = floatStream(source, semantic);
    if (stream === undefined) continue;
    const { data, components } = stream;
    const turned = new Float32Array(data.length);
    const scratch = new Float32Array(3);
    for (let vertex = 0; vertex * components < data.length; vertex += 1) {
      const at = vertex * components;
      skinVertex(
        joints,
        indices.data,
        weights.data,
        vertex * indices.components,
        data[at] ?? 0,
        data[at + 1] ?? 0,
        data[at + 2] ?? 0,
        0,
        scratch,
        0,
      );
      const size = Math.hypot(scratch[0] ?? 0, scratch[1] ?? 0, scratch[2] ?? 0) || 1;
      turned[at] = (scratch[0] ?? 0) / size;
      turned[at + 1] = (scratch[1] ?? 0) / size;
      turned[at + 2] = (scratch[2] ?? 0) / size;
      if (components > 3) turned[at + 3] = data[at + 3] ?? 1;
    }
    mesh.setVertexStream(semantic, turned, components);
  }
  for (const semantic of [SEMANTIC_TEXCOORD0, SEMANTIC_COLOR] as const) {
    const stream = floatStream(source, semantic);
    if (stream !== undefined) mesh.setVertexStream(semantic, stream.data, stream.components);
  }
  const all: number[] = [];
  source.getIndices(all);
  const kept: number[] = [];
  for (let at = 0; at + 2 < all.length; at += 3) {
    const a = all[at] ?? 0;
    const b = all[at + 1] ?? 0;
    const c = all[at + 2] ?? 0;
    const low = (vertex: number) => (positions[vertex * 3 + 1] ?? 0) < -FOOTWELL_CUT;
    if (low(a) && low(b) && low(c)) continue;
    kept.push(a, b, c);
  }
  mesh.setIndices(Uint32Array.from(kept));
  mesh.update();
  mesh.incRefCount();
  return mesh;
}

/**
 * A character model seated in the `drive` pose, its hands reaching as `reachFor` says once the
 * seated body is measured (the seat fitting raises or scales it by the crown and the shoulders).
 * Undefined when the model has no rig to pose. The meshes are new: release them with
 * `releaseSeated`.
 */
export function bakeSeated(
  device: GraphicsDevice,
  model: LoadedModel,
  pose: ReadonlyMap<string, Quat>,
  reachFor: (body: SeatedBody) => SeatReach,
): SeatedFigure | undefined {
  const root = model.instantiateRenderEntity();
  try {
    applyBoneRotations(root, pose);
    const hips = root.findByName(`${BONE_PREFIX}Hips`);
    if (hips === null) return undefined;
    const { x, y, z } = hips.getPosition();
    const hip = { x, y, z };
    const byLevel = skinnedByLevel(root);
    const coarsest = byLevel.get(Math.max(...byLevel.keys()));
    if (coarsest === undefined) return undefined;
    const crown = crownOf(coarsest, hip);
    const shoulders = [
      root.findByName(`${BONE_PREFIX}LeftArm`),
      root.findByName(`${BONE_PREFIX}RightArm`),
    ];
    const heights = shoulders.flatMap((node) =>
      node === null ? [] : [node.getPosition().y - hip.y],
    );
    const shoulder =
      heights.length === 0 ? crown * 0.6 : heights.reduce((a, b) => a + b) / heights.length;

    const reach = reachFor({ crown, shoulder });
    /** Reaches both hands for the targets with the seat `forward` meters on; the most short. */
    const reachBoth = (forward: number): number => {
      let short = 0;
      for (const [index, side] of (['Left', 'Right'] as const).entries()) {
        const target = reach.targets[index];
        if (target === undefined) continue;
        // A held rim is reached by the knuckles: the wrist stays a palm's length back along the
        // hand, which keeps the clip's grip.
        const way = reach.grip ? handDirection(root, side) : undefined;
        const back = way === undefined ? 0 : PALM_LENGTH;
        const wrist = {
          x: hip.x + target.x - (way?.x ?? 0) * back,
          y: hip.y + target.y - (way?.y ?? 0) * back,
          z: hip.z + target.z - forward - (way?.z ?? 0) * back,
        };
        reachArm(root, side, wrist);
        const hand = root.findByName(`${BONE_PREFIX}${side}Hand`);
        if (hand === null) continue;
        const at = hand.getPosition();
        short = Math.max(short, Math.hypot(at.x - wrist.x, at.y - wrist.y, at.z - wrist.z));
      }
      return short;
    };
    // A driver whose arms end short of the rim slides the seat forward by the shortfall.
    const slide = reach.grip ? seatSlide(reachBoth(0)) : 0;
    if (slide > 0) reachBoth(slide);
    else if (!reach.grip) reachBoth(0);

    const levels = SEATED_LEVELS.map((level) =>
      (byLevel.get(level) ?? []).flatMap((skinned) => {
        const mesh = posedMesh(device, skinned, hip);
        return mesh === undefined ? [] : [{ mesh, material: skinned.material }];
      }),
    );
    if (levels.every((parts) => parts.length === 0)) return undefined;
    return { levels, crown, shoulder, slide };
  } finally {
    root.destroy();
  }
}

/** Drops the meshes of a seated figure once nothing draws them any more. */
export function releaseSeated(figure: SeatedFigure): void {
  for (const parts of figure.levels) {
    for (const { mesh } of parts) {
      mesh.decRefCount();
      if (mesh.refCount < 1) mesh.destroy();
    }
  }
}
