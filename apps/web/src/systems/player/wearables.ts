import { COSMETIC_SLOTS, type CosmeticCategory } from '@deeppull/game-data';
import { Bone, Matrix4, PropertyBinding, Skeleton, SkinnedMesh, type Object3D } from 'three';

import type { CatalogModelId } from '../../assets/manifest.ts';
import { cosmeticById, equippedOf } from '../../knowledge/cosmetics.ts';

/**
 * The wearable cosmetics on the player's figure (PRD 8.18, cosmetics C-178 to C-183): which
 * ones the public equipped word puts on, and how each model is fitted to the player model.
 *
 * - Vests, boots, and the bucket hat are skinned to a copy of the player's 52 Mixamo joints
 *   (same names, order, and parents), so their meshes are bound to the player's own bones by
 *   name and move with every clip.
 * - The hard hat and the captain hat are rigid: they hang on `mixamorig:Head` with the socket
 *   matrix their worn fit measured (`worn-fit.json`, `socket_matrix_gltf_column_major`: the
 *   wearable's root relative to the head bone of the rest player, glTF axes).
 *
 * Everything here is public: other players could see what a player wears.
 */

/** Wearable categories, in the order of their equip slots. */
export type WearableCategory = Extract<CosmeticCategory, 'hat' | 'vest' | 'boots'>;

const WEARABLE_CATEGORIES: readonly WearableCategory[] = ['hat', 'vest', 'boots'];

/** How a wearable model is fitted to the player. */
export type WearableFit =
  | { readonly kind: 'skinned' }
  | {
      readonly kind: 'rigid';
      /** The bone it hangs on, by its glTF name. */
      readonly bone: string;
      /** Its root relative to that bone, a column-major 4x4 matrix in glTF axes. */
      readonly socket: readonly number[];
    };

/** The head bone of the player model, by its glTF name. */
export const HEAD_BONE = 'mixamorig:Head';

/**
 * The fit of every wearable cosmetic, by its stable id. The rigid sockets are copied from
 * `assets-src/asset for game/cosmetics/<slug>/worn-fit.json` (`socket_matrix_gltf_column_major`)
 * and must be copied again whenever that file is refitted.
 */
export const WEARABLE_FITS: ReadonlyMap<number, WearableFit> = new Map<number, WearableFit>([
  // Bucket Hat (C-178, bucket-hat): skinned like the vests.
  [1, { kind: 'skinned' }],
  // Hard Hat (C-179, hard-hat).
  [
    2,
    {
      kind: 'rigid',
      bone: HEAD_BONE,
      socket: [
        -0.0905356, 1e-7, -0.9958932, 0, -0.0207592, 0.9997828, 0.0018873, 0, 0.9956767, 0.0208447,
        -0.0905159, 0, 0.0470155, 0.0334709, -0.000842, 1,
      ],
    },
  ],
  // Captain Hat (C-180, captain-hat).
  [
    3,
    {
      kind: 'rigid',
      bone: HEAD_BONE,
      socket: [
        -0.0905356, 1e-7, -0.9958932, 0, -0.0901636, 0.9958933, 0.0081968, 0, 0.9918032, 0.0905353,
        -0.0901638, 0, 0.0576173, 0.1639216, -0.0018058, 1,
      ],
    },
  ],
  // Fishing Vest (C-181), Hi-Vis Vest (C-182), Rubber Boots (C-183).
  [4, { kind: 'skinned' }],
  [5, { kind: 'skinned' }],
  [6, { kind: 'skinned' }],
]);

/** One wearable the player has on. */
export interface WornWearable {
  readonly category: WearableCategory;
  readonly cosmeticId: number;
  /** The manifest slot of its model. */
  readonly modelId: CatalogModelId;
  readonly fit: WearableFit;
}

/** The manifest slot of a wearable cosmetic's model: `cosmetic-004`. */
export function wearableModelId(cosmeticId: number): CatalogModelId {
  return `cosmetic-${String(cosmeticId).padStart(3, '0')}`;
}

/**
 * The wearables the equipped word puts on the player: at most one hat, one vest, and one pair
 * of boots. A slot that holds nothing, or an id that is not a wearable of that slot, adds
 * nothing.
 */
export function wornWearables(equippedWord: bigint): readonly WornWearable[] {
  const equipped = equippedOf(equippedWord);
  const worn: WornWearable[] = [];
  for (const slot of COSMETIC_SLOTS) {
    const category = WEARABLE_CATEGORIES.find((candidate) => candidate === slot.category);
    if (category === undefined) continue;
    const cosmeticId = equipped[slot.slot] ?? 0;
    const cosmetic = cosmeticById(cosmeticId);
    const fit = WEARABLE_FITS.get(cosmeticId);
    if (cosmetic?.category !== category || fit === undefined) continue;
    worn.push({ category, cosmeticId, modelId: wearableModelId(cosmeticId), fit });
  }
  return worn;
}

/** True while one of the worn wearables is a vest: the arms then keep clear of it. */
export function wearsVest(worn: readonly WornWearable[]): boolean {
  return worn.some((wearable) => wearable.category === 'vest');
}

// Bones by name.

/**
 * The name GLTFLoader gives a node: `mixamorig:Head` becomes `mixamorigHead`, because three
 * reserves `:` and `.` in animation track paths. Comparing keys matches a bone whether it is
 * named the glTF way or the three way.
 */
export function boneKey(name: string): string {
  return PropertyBinding.sanitizeNodeName(name);
}

/** Every bone under a root by its key. The first bone of a name wins. */
export function bonesByKey(root: Object3D): ReadonlyMap<string, Bone> {
  const bones = new Map<string, Bone>();
  root.traverse((object) => {
    if (!(object instanceof Bone)) return;
    const key = boneKey(object.name);
    // `instanceof` narrows to `Bone<any>`; the event map plays no part here.
    if (!bones.has(key)) bones.set(key, object as Bone);
  });
  return bones;
}

/** The bone of a glTF name, or undefined when the model has none of that name. */
export function boneNamed(bones: ReadonlyMap<string, Bone>, name: string): Bone | undefined {
  return bones.get(boneKey(name));
}

/**
 * A new skeleton for a wearable's skinned mesh made of the player's bones, matched by name in
 * the order of the mesh's own joints, with the mesh's own inverse bind matrices. Undefined when
 * the player lacks one of the joints: the wearable then cannot follow the player.
 */
export function playerSkeletonFor(
  mesh: SkinnedMesh,
  playerBones: ReadonlyMap<string, Bone>,
): Skeleton | undefined {
  const bones: Bone[] = [];
  for (const own of mesh.skeleton.bones) {
    const bone = playerBones.get(boneKey(own.name));
    if (bone === undefined) return undefined;
    bones.push(bone);
  }
  return new Skeleton(
    bones,
    mesh.skeleton.boneInverses.map((inverse) => inverse.clone()),
  );
}

/**
 * Binds every skinned mesh of a wearable to the player's bones by name, then takes the
 * wearable's own copy of the skeleton out of it. In the attached bind mode a skinned mesh is
 * placed by its bones alone, so the wearable can hang anywhere under the player.
 *
 * @returns False, with the wearable left untouched, when it has no skinned mesh or the player
 *   lacks one of its joints.
 */
export function bindSkinnedWearable(
  wearable: Object3D,
  playerBones: ReadonlyMap<string, Bone>,
): boolean {
  const meshes: SkinnedMesh[] = [];
  wearable.traverse((object) => {
    if (object instanceof SkinnedMesh) meshes.push(object as SkinnedMesh);
  });
  if (meshes.length === 0) return false;
  const skeletons = meshes.map((mesh) => playerSkeletonFor(mesh, playerBones));
  if (skeletons.some((skeleton) => skeleton === undefined)) return false;
  const ownBones = new Set<Bone>();
  for (const [index, mesh] of meshes.entries()) {
    const skeleton = skeletons[index];
    if (skeleton === undefined) return false;
    for (const bone of mesh.skeleton.bones) ownBones.add(bone);
    mesh.bind(skeleton, mesh.bindMatrix);
  }
  // The wearable's own joints are not animated any more: drop the roots of their trees.
  for (const bone of ownBones) {
    if (!(bone.parent instanceof Bone)) bone.removeFromParent();
  }
  return true;
}

/**
 * The socket matrix of a rigid wearable from its column-major numbers (the order of
 * `Matrix4.fromArray`). Throws for anything but 16 finite numbers.
 */
export function socketMatrix(columnMajor: readonly number[]): Matrix4 {
  if (columnMajor.length !== 16 || columnMajor.some((value) => !Number.isFinite(value))) {
    throw new RangeError('A socket matrix has 16 finite numbers.');
  }
  return new Matrix4().fromArray([...columnMajor]);
}

/**
 * Places a rigid wearable in the frame of its bone with its socket matrix, and finds that bone
 * of the player. The caller hangs the wearable on the bone (`bone.add`).
 *
 * @returns The bone, or undefined, with the wearable left untouched, when the player has no
 *   bone of that name.
 */
export function socketRigidWearable(
  wearable: Object3D,
  fit: Extract<WearableFit, { kind: 'rigid' }>,
  playerBones: ReadonlyMap<string, Bone>,
): Bone | undefined {
  const bone = boneNamed(playerBones, fit.bone);
  if (bone === undefined) return undefined;
  socketMatrix(fit.socket).decompose(wearable.position, wearable.quaternion, wearable.scale);
  return bone;
}
