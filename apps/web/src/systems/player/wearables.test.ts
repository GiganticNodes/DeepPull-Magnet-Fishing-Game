import { COSMETIC_SLOT_BITS, COSMETICS } from '@deeppull/game-data';
import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  Group,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  Vector3,
  type Object3D,
} from 'three';
import { describe, expect, it } from 'vitest';

import { modelSlotOf } from '../../assets/manifest.ts';
import {
  HEAD_BONE,
  WEARABLE_FITS,
  bindSkinnedWearable,
  boneKey,
  boneNamed,
  bonesByKey,
  playerSkeletonFor,
  socketMatrix,
  socketRigidWearable,
  wearableModelId,
  wearsVest,
  wornWearables,
  type WearableFit,
} from './wearables.ts';

/** The joints of the test rig, parent first, with their offsets from the parent. */
const JOINTS: readonly (readonly [
  string,
  string | undefined,
  readonly [number, number, number],
])[] = [
  ['mixamorig:Hips', undefined, [0, 0.92, 0]],
  ['mixamorig:Spine', 'mixamorig:Hips', [0, 0.1, 0]],
  ['mixamorig:Neck', 'mixamorig:Spine', [0, 0.4, 0]],
  ['mixamorig:Head', 'mixamorig:Neck', [0, 0.08, 0]],
  ['mixamorig:LeftArm', 'mixamorig:Spine', [0.17, 0.3, 0]],
  ['mixamorig:LeftForeArm', 'mixamorig:LeftArm', [0, -0.23, 0]],
];

/** A rig like the player's: three names its bones without the reserved `:`. */
function rig(nameOf: (name: string) => string = boneKey): {
  readonly root: Group;
  readonly bones: Bone[];
} {
  const root = new Group();
  const bones: Bone[] = [];
  const byName = new Map<string, Bone>();
  for (const [name, parent, offset] of JOINTS) {
    const bone = new Bone();
    bone.name = nameOf(name);
    bone.position.set(...offset);
    (parent === undefined ? root : byName.get(parent))?.add(bone);
    byName.set(name, bone);
    bones.push(bone);
  }
  root.updateMatrixWorld(true);
  return { root, bones };
}

/** A wearable like a vest: its own copy of the joints and one mesh skinned to them. */
function skinnedWearable(nameOf?: (name: string) => string): {
  readonly root: Group;
  readonly mesh: SkinnedMesh;
} {
  const { root, bones } = rig(nameOf);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 1.3, 0]), 3));
  geometry.setAttribute('skinIndex', new BufferAttribute(new Uint16Array([1, 0, 0, 0]), 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array([1, 0, 0, 0]), 4));
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
  root.add(mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new Skeleton(bones));
  return { root, mesh };
}

function bonesUnder(root: Object3D): Bone[] {
  const found: Bone[] = [];
  root.traverse((object) => {
    if (object instanceof Bone) found.push(object as Bone);
  });
  return found;
}

function word(hat: number, vest: number, boots: number): bigint {
  const bits = BigInt(COSMETIC_SLOT_BITS);
  return BigInt(hat) | (BigInt(vest) << bits) | (BigInt(boots) << (2n * bits));
}

describe('wearable fits', () => {
  it('fits every wearable cosmetic of the catalog, and nothing else', () => {
    const wearables = COSMETICS.filter((cosmetic) =>
      ['hat', 'vest', 'boots'].includes(cosmetic.category),
    );
    expect([...WEARABLE_FITS.keys()].sort((a, b) => a - b)).toEqual(
      wearables.map((cosmetic) => cosmetic.id),
    );
  });

  it('hangs the hard hat and the captain hat on the head, and skins the rest', () => {
    const kinds = Object.fromEntries(
      COSMETICS.filter((cosmetic) => WEARABLE_FITS.has(cosmetic.id)).map((cosmetic) => [
        cosmetic.name,
        WEARABLE_FITS.get(cosmetic.id)?.kind,
      ]),
    );
    expect(kinds).toEqual({
      'Bucket Hat': 'skinned',
      'Hard Hat': 'rigid',
      'Captain Hat': 'rigid',
      'Fishing Vest': 'skinned',
      'Hi-Vis Vest': 'skinned',
      'Rubber Boots': 'skinned',
    });
  });

  it('names a model slot of the manifest for every wearable', () => {
    for (const id of WEARABLE_FITS.keys()) {
      expect(() => modelSlotOf(wearableModelId(id))).not.toThrow();
    }
    expect(wearableModelId(4)).toBe('cosmetic-004');
  });

  it('keeps every socket a rigid placement: no scale, no shear', () => {
    for (const fit of WEARABLE_FITS.values()) {
      if (fit.kind !== 'rigid') continue;
      expect(fit.bone).toBe(HEAD_BONE);
      const matrix = socketMatrix(fit.socket);
      expect(matrix.determinant()).toBeCloseTo(1, 4);
      const position = new Vector3();
      const scale = new Vector3();
      matrix.decompose(position, new Quaternion(), scale);
      expect(scale.x).toBeCloseTo(1, 4);
      expect(scale.y).toBeCloseTo(1, 4);
      expect(scale.z).toBeCloseTo(1, 4);
      // Within a head's reach of the head joint.
      expect(position.length()).toBeLessThan(0.25);
    }
  });
});

describe('worn wearables', () => {
  it('puts on the hat, the vest, and the boots of the equipped word', () => {
    const worn = wornWearables(word(3, 4, 6));
    expect(
      worn.map(({ category, cosmeticId, modelId }) => ({ category, cosmeticId, modelId })),
    ).toEqual([
      { category: 'hat', cosmeticId: 3, modelId: 'cosmetic-003' },
      { category: 'vest', cosmeticId: 4, modelId: 'cosmetic-004' },
      { category: 'boots', cosmeticId: 6, modelId: 'cosmetic-006' },
    ]);
    expect(worn[0]?.fit.kind).toBe('rigid');
    expect(wearsVest(worn)).toBe(true);
  });

  it('puts on nothing for empty slots', () => {
    expect(wornWearables(0n)).toEqual([]);
    expect(wornWearables(word(1, 0, 0)).map((wearable) => wearable.cosmeticId)).toEqual([1]);
    expect(wearsVest(wornWearables(word(1, 0, 6)))).toBe(false);
  });

  it('ignores an id that is not a wearable of its slot', () => {
    // A vest id in the hat slot, a hat id in the vest slot, a paint id in the boots slot.
    expect(wornWearables(word(4, 2, 7))).toEqual([]);
  });

  it('ignores the vehicle and magnet slots', () => {
    const bits = BigInt(COSMETIC_SLOT_BITS);
    // A paint in the first paint slot (slot 3).
    expect(wornWearables(7n << (3n * bits))).toEqual([]);
  });
});

describe('bones by name', () => {
  it('matches a glTF name and the name GLTFLoader gives the node', () => {
    expect(boneKey('mixamorig:Head')).toBe('mixamorigHead');
    expect(boneKey('mixamorigHead')).toBe('mixamorigHead');
    const { root } = rig();
    const bones = bonesByKey(root);
    expect(bones.size).toBe(JOINTS.length);
    expect(boneNamed(bones, 'mixamorig:Head')?.name).toBe('mixamorigHead');
    expect(boneNamed(bones, 'mixamorig:RightArm')).toBeUndefined();
  });
});

describe('skinned wearables', () => {
  it('builds a skeleton of the player bones in the order of the mesh joints', () => {
    const player = rig();
    const { mesh } = skinnedWearable();
    const ownInverses = mesh.skeleton.boneInverses.map((inverse) => inverse.clone());
    const skeleton = playerSkeletonFor(mesh, bonesByKey(player.root));
    expect(skeleton?.bones).toEqual(player.bones);
    for (const [index, inverse] of (skeleton?.boneInverses ?? []).entries()) {
      expect(inverse.equals(ownInverses[index] ?? new Matrix4())).toBe(true);
    }
  });

  it('binds every skinned mesh to the player bones and drops its own joints', () => {
    const player = rig();
    const wearable = skinnedWearable();
    expect(bindSkinnedWearable(wearable.root, bonesByKey(player.root))).toBe(true);
    expect(wearable.mesh.skeleton.bones).toEqual(player.bones);
    expect(bonesUnder(wearable.root)).toEqual([]);
  });

  it('matches the joints whether they carry glTF names or three names', () => {
    const player = rig((name) => name);
    const wearable = skinnedWearable();
    expect(bindSkinnedWearable(wearable.root, bonesByKey(player.root))).toBe(true);
    expect(wearable.mesh.skeleton.bones.map((bone) => bone.name)).toEqual(
      JOINTS.map(([name]) => name),
    );
  });

  it('moves the wearable with the player skeleton', () => {
    const player = rig();
    const wearable = skinnedWearable();
    bindSkinnedWearable(wearable.root, bonesByKey(player.root));
    player.root.add(wearable.root);
    // The vertex follows the spine: lift the hips by 10 cm.
    const hips = player.bones[0];
    hips?.position.setY(1.02);
    player.root.updateMatrixWorld(true);
    wearable.mesh.skeleton.update();
    const vertex = wearable.mesh.getVertexPosition(0, new Vector3());
    vertex.applyMatrix4(wearable.mesh.matrixWorld);
    expect(vertex.y).toBeCloseTo(1.4, 5);
  });

  it('leaves a wearable alone when the player lacks one of its joints', () => {
    const player = rig();
    player.bones.at(-1)?.removeFromParent();
    const wearable = skinnedWearable();
    const before = wearable.mesh.skeleton;
    expect(bindSkinnedWearable(wearable.root, bonesByKey(player.root))).toBe(false);
    expect(wearable.mesh.skeleton).toBe(before);
    expect(bonesUnder(wearable.root)).toHaveLength(JOINTS.length);
  });

  it('refuses a wearable without a skinned mesh', () => {
    expect(bindSkinnedWearable(new Group(), bonesByKey(rig().root))).toBe(false);
  });
});

describe('rigid wearables', () => {
  const HARD_HAT = WEARABLE_FITS.get(2) as Extract<WearableFit, { kind: 'rigid' }>;

  it('reads the socket as a column-major matrix', () => {
    const matrix = socketMatrix(HARD_HAT.socket);
    // The translation is the last column.
    expect(matrix.elements.slice(12, 15)).toEqual([0.0470155, 0.0334709, -0.000842]);
    expect(() => socketMatrix([1, 0, 0])).toThrow(RangeError);
    expect(() => socketMatrix([...HARD_HAT.socket.slice(0, 15), Number.NaN])).toThrow(RangeError);
  });

  it('hangs the hat on the head with the socket matrix', () => {
    const player = rig();
    const head = boneNamed(bonesByKey(player.root), HEAD_BONE);
    // A turned head: the hat must turn with it.
    head?.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), 0.6);
    const hat = new Group();
    const bone = socketRigidWearable(hat, HARD_HAT, bonesByKey(player.root));
    expect(bone).toBe(head);
    bone?.add(hat);
    player.root.updateMatrixWorld(true);
    const expected = new Matrix4()
      .copy(head?.matrixWorld ?? new Matrix4())
      .multiply(socketMatrix(HARD_HAT.socket));
    for (const [index, value] of hat.matrixWorld.elements.entries()) {
      expect(value).toBeCloseTo(expected.elements[index] ?? Number.NaN, 5);
    }
  });

  it('leaves the hat alone when the player has no head bone', () => {
    const player = rig();
    const hat = new Group();
    const without = new Map(bonesByKey(player.root));
    without.delete(boneKey(HEAD_BONE));
    expect(socketRigidWearable(hat, HARD_HAT, without)).toBeUndefined();
    expect(hat.position.length()).toBe(0);
  });
});
