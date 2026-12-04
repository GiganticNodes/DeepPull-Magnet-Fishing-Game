import { COSMETIC_SLOTS, type CosmeticCategory } from '@deeppull/game-data';
import { Mat4, Quat, Vec3, type Entity, type GraphNode, type Skin } from 'playcanvas';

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

/** three's reserved characters of animation track paths. */
const RESERVED = /[[\].:/]/g;

/**
 * A bone name with whitespace turned into `_` and the characters `[ ] . : /` removed, the way
 * three's `PropertyBinding.sanitizeNodeName` named nodes: `mixamorig:Head` becomes
 * `mixamorigHead`. PlayCanvas keeps the glTF names (ADR 0010), but the boot tuck data and older
 * exports may use either spelling, so lookups compare keys and match a bone named either way.
 */
export function boneKey(name: string): string {
  return name.replace(/\s/g, '_').replace(RESERVED, '');
}

/**
 * Every node under a root (the root itself excluded) by its key, the first of a name in depth
 * first order winning. PlayCanvas has no bone type: the joints of a skin are plain nodes, found
 * by their glTF names.
 */
export function bonesByKey(root: GraphNode): ReadonlyMap<string, GraphNode> {
  const bones = new Map<string, GraphNode>();
  root.forEach((node) => {
    if (node === root) return;
    const key = boneKey(node.name);
    if (!bones.has(key)) bones.set(key, node);
  });
  return bones;
}

/** The bone of a glTF name, or undefined when the model has none of that name. */
export function boneNamed(
  bones: ReadonlyMap<string, GraphNode>,
  name: string,
): GraphNode | undefined {
  return bones.get(boneKey(name));
}

/**
 * The player's bones for a wearable's skin, matched by name in the order of the skin's joints.
 * Undefined when the player lacks one of the joints, or names it differently: the engine binds a
 * skin to the bones of its exact glTF names, so the wearable then cannot follow the player.
 */
export function playerSkeletonFor(
  skin: Skin,
  playerBones: ReadonlyMap<string, GraphNode>,
): readonly GraphNode[] | undefined {
  const bones: GraphNode[] = [];
  for (const name of skin.boneNames) {
    const bone = boneNamed(playerBones, name);
    if (bone?.name !== name) return undefined;
    bones.push(bone);
  }
  return bones;
}

/**
 * Binds every skinned mesh of a wearable to the player's bones by name, then takes the
 * wearable's own copy of the skeleton out of it. The render components of the wearable take the
 * player's root as their root bone, so the engine resolves their skins against the player's
 * skeleton (and again whenever a level of detail is switched back on). A skinned mesh is placed
 * by its bones alone, so the wearable can hang anywhere under the player.
 *
 * @returns False, with the wearable left untouched, when it has no skinned mesh or the player
 *   lacks one of its joints.
 */
export function bindSkinnedWearable(
  wearable: Entity,
  playerRoot: Entity,
  playerBones: ReadonlyMap<string, GraphNode>,
): boolean {
  const renders = wearable
    .findComponents('render')
    .filter((render) => render.meshInstances.some((instance) => instance.mesh?.skin));
  if (renders.length === 0) return false;
  const ownBones = new Set<GraphNode>();
  for (const render of renders) {
    for (const instance of render.meshInstances) {
      const skin = instance.mesh?.skin;
      if (!skin) continue;
      if (playerSkeletonFor(skin, playerBones) === undefined) return false;
      for (const name of skin.boneNames) {
        const own = wearable.findByName(name);
        if (own !== null && own !== wearable) ownBones.add(own);
      }
    }
  }
  for (const render of renders) render.rootBone = playerRoot;
  // The wearable's own joints are not animated any more: drop the roots of their trees.
  for (const bone of ownBones) {
    if (bone.parent === null || !ownBones.has(bone.parent)) bone.destroy();
  }
  return true;
}

/**
 * The socket matrix of a rigid wearable from its column-major numbers (the order of
 * `Mat4.set`, as of three's `Matrix4.fromArray`). Throws for anything but 16 finite numbers.
 */
export function socketMatrix(columnMajor: readonly number[]): Mat4 {
  if (columnMajor.length !== 16 || columnMajor.some((value) => !Number.isFinite(value))) {
    throw new RangeError('A socket matrix has 16 finite numbers.');
  }
  return new Mat4().set([...columnMajor]);
}

/**
 * Places a rigid wearable in the frame of its bone with its socket matrix, and finds that bone
 * of the player. The caller hangs the wearable on the bone (`bone.addChild`).
 *
 * @returns The bone, or undefined, with the wearable left untouched, when the player has no
 *   bone of that name.
 */
export function socketRigidWearable(
  wearable: GraphNode,
  fit: Extract<WearableFit, { kind: 'rigid' }>,
  playerBones: ReadonlyMap<string, GraphNode>,
): GraphNode | undefined {
  const bone = boneNamed(playerBones, fit.bone);
  if (bone === undefined) return undefined;
  const socket = socketMatrix(fit.socket);
  wearable.setLocalPosition(socket.getTranslation(new Vec3()));
  wearable.setLocalRotation(new Quat().setFromMat4(socket));
  wearable.setLocalScale(socket.getScale(new Vec3()));
  return bone;
}
