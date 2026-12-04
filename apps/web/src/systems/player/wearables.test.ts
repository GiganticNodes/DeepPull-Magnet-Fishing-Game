import { COSMETIC_SLOT_BITS, COSMETICS } from '@deeppull/game-data';
import {
  AppBase,
  AppOptions,
  Entity,
  GraphNode,
  Mat4,
  Mesh,
  MeshInstance,
  NullGraphicsDevice,
  Quat,
  RenderComponentSystem,
  SEMANTIC_BLENDINDICES,
  SEMANTIC_BLENDWEIGHT,
  SEMANTIC_POSITION,
  Skin,
  StandardMaterial,
  TYPE_UINT8,
  Vec3,
  type MeshInstance as MeshInstanceType,
} from 'playcanvas';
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

const device = new NullGraphicsDevice({ width: 1, height: 1 });

// Entities need an application with the render component system; nothing is drawn.
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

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

/** A rig like the player's: entities named as in the glTF file, under a root. */
function rig(nameOf: (name: string) => string = (name) => name): {
  readonly root: Entity;
  readonly bones: Entity[];
} {
  const root = new Entity('Scene', app);
  const bones: Entity[] = [];
  const byName = new Map<string, Entity>();
  for (const [name, parent, offset] of JOINTS) {
    const bone = new Entity(nameOf(name), app);
    bone.setLocalPosition(...offset);
    (parent === undefined ? root : byName.get(parent))?.addChild(bone);
    byName.set(name, bone);
    bones.push(bone);
  }
  return { root, bones };
}

/**
 * A wearable like a vest: its own copy of the joints and one mesh skinned to them, bound the way
 * the GLB container binds it (the root as the root bone of the render component).
 */
function skinnedWearable(nameOf?: (name: string) => string): {
  readonly root: Entity;
  readonly instance: MeshInstanceType;
  readonly skin: Skin;
} {
  const { root, bones } = rig(nameOf);
  const mesh = new Mesh(device);
  mesh.setVertexStream(SEMANTIC_POSITION, [0, 1.3, 0], 3);
  mesh.setVertexStream(SEMANTIC_BLENDINDICES, [1, 0, 0, 0], 4, 1, TYPE_UINT8);
  mesh.setVertexStream(SEMANTIC_BLENDWEIGHT, [1, 0, 0, 0], 4);
  mesh.update();
  const skin = new Skin(
    device,
    bones.map((bone) => new Mat4().copy(bone.getWorldTransform()).invert()),
    bones.map((bone) => bone.name),
  );
  mesh.skin = skin;
  const instance = new MeshInstance(mesh, new StandardMaterial());
  const holder = new Entity('vest_LOD0', app);
  holder.addComponent('render', { meshInstances: [instance] });
  root.addChild(holder);
  const render = holder.render;
  if (render !== undefined) render.rootBone = root;
  return { root, instance, skin };
}

function nodesUnder(root: GraphNode): GraphNode[] {
  const found: GraphNode[] = [];
  root.forEach((node) => {
    if (node !== root) found.push(node);
  });
  return found;
}

function word(hat: number, vest: number, boots: number): bigint {
  const bits = BigInt(COSMETIC_SLOT_BITS);
  return BigInt(hat) | (BigInt(vest) << bits) | (BigInt(boots) << (2n * bits));
}

/** The determinant of the turn and scale part of a matrix. */
function determinant3(matrix: Mat4): number {
  const d = matrix.data;
  const [a, b, c, e, f, g, h, i, j] = [d[0], d[1], d[2], d[4], d[5], d[6], d[8], d[9], d[10]].map(
    (value) => value ?? 0,
  ) as [number, number, number, number, number, number, number, number, number];
  return a * (f * j - g * i) - b * (e * j - g * h) + c * (e * i - f * h);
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
      expect(determinant3(matrix)).toBeCloseTo(1, 4);
      const scale = matrix.getScale(new Vec3());
      expect(scale.x).toBeCloseTo(1, 4);
      expect(scale.y).toBeCloseTo(1, 4);
      expect(scale.z).toBeCloseTo(1, 4);
      // Within a head's reach of the head joint.
      expect(matrix.getTranslation(new Vec3()).length()).toBeLessThan(0.25);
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
  it('matches a glTF name and the name three gave the node', () => {
    expect(boneKey('mixamorig:Head')).toBe('mixamorigHead');
    expect(boneKey('mixamorigHead')).toBe('mixamorigHead');
    const { root } = rig();
    const bones = bonesByKey(root);
    expect(bones.size).toBe(JOINTS.length);
    expect(boneNamed(bones, 'mixamorig:Head')?.name).toBe('mixamorig:Head');
    expect(boneNamed(bones, 'mixamorigHead')?.name).toBe('mixamorig:Head');
    expect(boneNamed(bones, 'mixamorig:RightArm')).toBeUndefined();
  });
});

describe('skinned wearables', () => {
  it('finds the player bones in the order of the skin joints', () => {
    const player = rig();
    const { skin } = skinnedWearable();
    expect(playerSkeletonFor(skin, bonesByKey(player.root))).toEqual(player.bones);
  });

  it('binds every skinned mesh to the player bones and drops its own joints', () => {
    const player = rig();
    const wearable = skinnedWearable();
    expect(bindSkinnedWearable(wearable.root, player.root, bonesByKey(player.root))).toBe(true);
    expect(wearable.instance.skinInstance?.bones).toEqual(player.bones);
    expect(nodesUnder(wearable.root).map((node) => node.name)).toEqual(['vest_LOD0']);
  });

  it('keeps the binding when a level of detail is switched off and on again', () => {
    const player = rig();
    const wearable = skinnedWearable();
    bindSkinnedWearable(wearable.root, player.root, bonesByKey(player.root));
    app.root.addChild(player.root);
    player.root.addChild(wearable.root);
    const holder = wearable.root.findByName('vest_LOD0');
    if (!(holder instanceof Entity)) throw new Error('No mesh entity.');
    holder.enabled = false;
    holder.enabled = true;
    expect(wearable.instance.skinInstance?.bones).toEqual(player.bones);
    player.root.destroy();
  });

  it('refuses a player whose joints carry other names than the skin', () => {
    // The engine binds a skin by the exact glTF names, so a sanitized rig cannot carry it.
    const player = rig(boneKey);
    const wearable = skinnedWearable();
    expect(bindSkinnedWearable(wearable.root, player.root, bonesByKey(player.root))).toBe(false);
  });

  it('moves the wearable with the player skeleton', () => {
    const player = rig();
    const wearable = skinnedWearable();
    bindSkinnedWearable(wearable.root, player.root, bonesByKey(player.root));
    player.root.addChild(wearable.root);
    // The vertex follows the spine: lift the hips by 10 cm.
    player.bones[0]?.setLocalPosition(0, 1.02, 0);
    const skinInstance = wearable.instance.skinInstance;
    const node = wearable.instance.node;
    if (skinInstance === null) throw new Error('No skin instance.');
    skinInstance.updateMatrices(node, 1);
    const joint: unknown = skinInstance.matrices[1];
    if (!(joint instanceof Mat4)) throw new Error('No skin matrix.');
    const vertex = new Mat4()
      .mul2(node.getWorldTransform(), joint)
      .transformPoint(new Vec3(0, 1.3, 0), new Vec3());
    expect(vertex.y).toBeCloseTo(1.4, 5);
  });

  it('leaves a wearable alone when the player lacks one of its joints', () => {
    const player = rig();
    player.bones.at(-1)?.destroy();
    const wearable = skinnedWearable();
    const before = wearable.instance.skinInstance;
    expect(bindSkinnedWearable(wearable.root, player.root, bonesByKey(player.root))).toBe(false);
    expect(wearable.instance.skinInstance).toBe(before);
    expect(nodesUnder(wearable.root)).toHaveLength(JOINTS.length + 1);
  });

  it('refuses a wearable without a skinned mesh', () => {
    const player = rig();
    expect(
      bindSkinnedWearable(new Entity('empty', app), player.root, bonesByKey(player.root)),
    ).toBe(false);
  });
});

describe('rigid wearables', () => {
  const HARD_HAT = WEARABLE_FITS.get(2) as Extract<WearableFit, { kind: 'rigid' }>;

  it('reads the socket as a column-major matrix', () => {
    const matrix = socketMatrix(HARD_HAT.socket);
    // The translation is the last column.
    const translation = matrix.getTranslation(new Vec3());
    expect(translation.x).toBeCloseTo(0.0470155, 7);
    expect(translation.y).toBeCloseTo(0.0334709, 7);
    expect(translation.z).toBeCloseTo(-0.000842, 7);
    expect(() => socketMatrix([1, 0, 0])).toThrow(RangeError);
    expect(() => socketMatrix([...HARD_HAT.socket.slice(0, 15), Number.NaN])).toThrow(RangeError);
  });

  it('hangs the hat on the head with the socket matrix', () => {
    const player = rig();
    const head = boneNamed(bonesByKey(player.root), HEAD_BONE);
    // A turned head: the hat must turn with it.
    head?.setLocalRotation(new Quat().setFromAxisAngle(Vec3.UP, (0.6 * 180) / Math.PI));
    const hat = new GraphNode('hat');
    const bone = socketRigidWearable(hat, HARD_HAT, bonesByKey(player.root));
    expect(bone).toBe(head);
    bone?.addChild(hat);
    const expected = new Mat4().mul2(
      head?.getWorldTransform() ?? new Mat4(),
      socketMatrix(HARD_HAT.socket),
    );
    for (const [index, value] of hat.getWorldTransform().data.entries()) {
      expect(value).toBeCloseTo(expected.data[index] ?? Number.NaN, 5);
    }
  });

  it('leaves the hat alone when the player has no head bone', () => {
    const player = rig();
    const hat = new GraphNode('hat');
    const without = new Map(bonesByKey(player.root));
    without.delete(boneKey(HEAD_BONE));
    expect(socketRigidWearable(hat, HARD_HAT, without)).toBeUndefined();
    expect(hat.getLocalPosition().length()).toBe(0);
  });
});
