import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { GraphNode, Quat, Vec3 } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { modelSlotOf } from '../../assets/manifest.ts';
import {
  HurtPose,
  HurtPoser,
  POSE_RIGS,
  createPoseInput,
  hurtPose,
  isRestPose,
  type PoseInput,
} from './hurt-pose.ts';
import type { AnimalSpecies } from './species.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

interface GltfNode {
  readonly name?: string;
  readonly translation?: readonly number[];
  readonly rotation?: readonly number[];
  readonly scale?: readonly number[];
  readonly children?: readonly number[];
}

/** The node tree of a shipped GLB as graph nodes in their rest pose, under a frame node. */
function skeletonOf(species: AnimalSpecies): GraphNode | undefined {
  const slot = modelSlotOf(species);
  const file = path.join(PUBLIC, slot.path);
  if (!slot.available || !existsSync(file)) return undefined;
  const bytes = readFileSync(file);
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + length).toString('utf8')) as {
    nodes: GltfNode[];
    scenes: { nodes: number[] }[];
  };
  const nodes = json.nodes.map((source, index) => {
    const node = new GraphNode(source.name ?? `node-${index}`);
    const [tx = 0, ty = 0, tz = 0] = source.translation ?? [];
    const [rx = 0, ry = 0, rz = 0, rw = 1] = source.rotation ?? [];
    const [sx = 1, sy = 1, sz = 1] = source.scale ?? [];
    node.setLocalPosition(tx, ty, tz);
    node.setLocalRotation(new Quat(rx, ry, rz, rw));
    node.setLocalScale(sx, sy, sz);
    return node;
  });
  for (const [index, source] of json.nodes.entries()) {
    for (const child of source.children ?? []) {
      const node = nodes[child];
      if (node !== undefined) nodes[index]?.addChild(node);
    }
  }
  const frame = new GraphNode('frame');
  for (const root of json.scenes[0]?.nodes ?? []) {
    const node = nodes[root];
    if (node !== undefined) frame.addChild(node);
  }
  return frame;
}

/** Where a joint (the head of a bone) is. */
function jointOf(frame: GraphNode, bone: string): Vec3 {
  const node = frame.findByName(bone);
  if (node === null) throw new Error(`No bone ${bone}`);
  return node.getPosition().clone();
}

/** A point `reach` meters along a bone (glTF bones from Blender point along their local +Y). */
function alongOf(frame: GraphNode, bone: string, reach: number): Vec3 {
  const node = frame.findByName(bone);
  if (node === null) throw new Error(`No bone ${bone}`);
  const out = new Vec3();
  node.getWorldTransform().transformPoint(new Vec3(0, reach, 0), out);
  return out;
}

/** The skeleton of `species` posed by `input`, or undefined when its model is not shipped. */
function posedFrame(species: AnimalSpecies, input: Partial<PoseInput>): GraphNode | undefined {
  const frame = skeletonOf(species);
  if (frame === undefined) return undefined;
  const pose = new HurtPose(POSE_RIGS[species]);
  hurtPose(POSE_RIGS[species], { ...createPoseInput(), ...input }, pose);
  new HurtPoser(frame, pose).apply();
  return frame;
}

/** The joints of `bones` at rest and after the pose of `input`. */
function moves(
  species: AnimalSpecies,
  input: Partial<PoseInput>,
  bones: readonly string[],
): { readonly rest: Vec3[]; readonly moved: Vec3[] } | undefined {
  const frame = skeletonOf(species);
  const posed = posedFrame(species, input);
  if (frame === undefined || posed === undefined) return undefined;
  return {
    rest: bones.map((bone) => jointOf(frame, bone)),
    moved: bones.map((bone) => jointOf(posed, bone)),
  };
}

/** How far each joint rose (meters, negative when it went down). */
function rises(result: { readonly rest: Vec3[]; readonly moved: Vec3[] }): number[] {
  return result.moved.map((point, index) => point.y - (result.rest[index]?.y ?? 0));
}

/** The lowest point of a paw: its toe joint and a short toe beyond it. */
function pawLow(frame: GraphNode, toe: string): number {
  return Math.min(jointOf(frame, toe).y, alongOf(frame, toe, 0.025).y);
}

const QUADRUPEDS = (Object.keys(POSE_RIGS) as AnimalSpecies[]).filter(
  (species) => !POSE_RIGS[species].bird,
);

// The shipped skeletons: the turns move the parts the way a hurt animal holds them. Each check
// poses the bones of the real file (its rest pose) and measures the joints in the animal's frame:
// up is +Y, the nose points +Z, its left is +X.
describe.skipIf(skeletonOf('dog') === undefined)('the hurt pose on the shipped dog', () => {
  it('drops the head, lays the ears back, and lowers the curled tail behind it', () => {
    const rest = skeletonOf('dog');
    const posed = posedFrame('dog', { cower: 1 });
    if (rest === undefined || posed === undefined) return;
    const nose = alongOf(posed, 'head', 0.08).y - alongOf(rest, 'head', 0.08).y;
    expect(nose).toBeLessThan(-0.05);
    // The ears lie back against the head: they point less along the muzzle than before.
    const along = (frame: GraphNode): number => {
      const ear = alongOf(frame, 'ear.L', 0.06).sub(jointOf(frame, 'ear.L')).normalize();
      const muzzle = alongOf(frame, 'head', 0.1).sub(jointOf(frame, 'head')).normalize();
      return ear.dot(muzzle);
    };
    expect(along(posed) - along(rest)).toBeLessThan(-0.4);
    // The tail tip, curled over the back at rest, ends low and behind the hips, above the ground.
    const tip = alongOf(posed, 'tail5', 0.05);
    const tipRest = alongOf(rest, 'tail5', 0.05);
    const hips = jointOf(rest, 'hips');
    expect(tip.y - tipRest.y).toBeLessThan(-0.2);
    expect(tip.z).toBeLessThan(hips.z - 0.15);
    expect(tip.y).toBeGreaterThan(0.15);
    // Every tail joint is behind the one before it: one tail held low, not a curl.
    const zs = ['tail1', 'tail2', 'tail3', 'tail4', 'tail5'].map((bone) => jointOf(posed, bone).z);
    for (let index = 1; index < zs.length; index += 1) {
      expect(zs[index] ?? 0).toBeLessThan(zs[index - 1] ?? 0);
    }
  });

  it('lifts the favored front paw off the ground and leaves the others planted', () => {
    const result = moves('dog', { limp: 1, leg: 'fl' }, ['finger.L', 'finger.R', 'toe.L', 'toe.R']);
    if (result === undefined) return;
    const [left = 0, right = 0, hindL = 0, hindR = 0] = rises(result);
    expect(left).toBeGreaterThan(0.06);
    expect(Math.abs(right)).toBeLessThan(1e-6);
    expect(Math.abs(hindL)).toBeLessThan(1e-6);
    expect(Math.abs(hindR)).toBeLessThan(1e-6);
    const rest = skeletonOf('dog');
    const posed = posedFrame('dog', { limp: 1, leg: 'fl' });
    if (rest === undefined || posed === undefined) return;
    // The whole paw is clear of the ground, folded under (not reaching forward).
    expect(pawLow(posed, 'finger.L') - pawLow(rest, 'finger.L')).toBeGreaterThan(0.04);
    expect(jointOf(posed, 'finger.L').z).toBeLessThan(jointOf(rest, 'finger.L').z + 0.02);
  });

  it('lifts the favored hind paw', () => {
    const result = moves('dog', { limp: 1, leg: 'hr' }, ['toe.R', 'toe.L', 'finger.R']);
    if (result === undefined) return;
    const [right = 0, left = 0, front = 0] = rises(result);
    expect(right).toBeGreaterThan(0.03);
    expect(Math.abs(left)).toBeLessThan(1e-6);
    expect(Math.abs(front)).toBeLessThan(1e-6);
  });

  it('nods the head with the stride of a front leg limp', () => {
    const up = posedFrame('dog', { limp: 1, leg: 'fr', moving: true, gait: 0.25 });
    const down = posedFrame('dog', { limp: 1, leg: 'fr', moving: true, gait: 0.75 });
    if (up === undefined || down === undefined) return;
    expect(alongOf(up, 'head', 0.08).y - alongOf(down, 'head', 0.08).y).toBeGreaterThan(0.02);
  });

  it('keeps every bone above the ground while it struggles up and lies slack', () => {
    for (const input of [
      { struggle: 1, time: 0.03 },
      { down: 1, cower: 1 },
    ]) {
      const posed = posedFrame('dog', input);
      if (posed === undefined) return;
      for (const bone of POSE_RIGS.dog.front.L) expect(jointOf(posed, bone).y).toBeGreaterThan(0);
      for (const bone of POSE_RIGS.dog.hind.R) expect(jointOf(posed, bone).y).toBeGreaterThan(0);
    }
  });
});

describe.skipIf(skeletonOf('cat') === undefined)('the hurt pose on the shipped cat', () => {
  it('drops the head, tucks the hanging tail under, and lifts the favored paw', () => {
    const rest = skeletonOf('cat');
    const posed = posedFrame('cat', { cower: 1, limp: 1, leg: 'fr' });
    if (rest === undefined || posed === undefined) return;
    expect(alongOf(posed, 'head', 0.05).y - alongOf(rest, 'head', 0.05).y).toBeLessThan(-0.02);
    // The tail hangs straighter down and its tip comes forward, under the body.
    const tip = alongOf(posed, 'tail5', 0.03);
    const tipRest = alongOf(rest, 'tail5', 0.03);
    expect(tip.z - tipRest.z).toBeGreaterThan(0.03);
    expect(tip.y).toBeGreaterThan(-0.01);
    expect(jointOf(posed, 'finger.R').y - jointOf(rest, 'finger.R').y).toBeGreaterThan(0.025);
    expect(jointOf(posed, 'finger.L').y - jointOf(rest, 'finger.L').y).toBeCloseTo(0, 6);
  });
});

describe.skipIf(skeletonOf('chicken') === undefined)('the hurt pose on the shipped chicken', () => {
  it('beats the folded wings out and up in mirror and keeps the feet planted', () => {
    const rest = skeletonOf('chicken');
    // A quarter of a 12 Hz beat: the wings at their widest.
    const posed = posedFrame('chicken', { flutter: 1, time: 1 / 48 });
    if (rest === undefined || posed === undefined) return;
    // The tips of the folded flight feathers.
    const leftTip = alongOf(posed, 'prim_mid.L', 0.08);
    const leftRest = alongOf(rest, 'prim_mid.L', 0.08);
    const rightTip = alongOf(posed, 'prim_mid.R', 0.08);
    const rightRest = alongOf(rest, 'prim_mid.R', 0.08);
    expect(leftTip.x - leftRest.x).toBeGreaterThan(0.03);
    expect(rightTip.x - rightRest.x).toBeLessThan(-0.03);
    expect(leftTip.y - leftRest.y).toBeGreaterThan(0.01);
    expect(rightTip.y - rightRest.y).toBeGreaterThan(0.01);
    for (const bone of ['toe.L', 'toe.R', 'tarsus.L']) {
      expect(jointOf(posed, bone).distance(jointOf(rest, bone))).toBeLessThan(1e-6);
    }
  });

  it('hunches the head down when cowed', () => {
    const rest = skeletonOf('chicken');
    const posed = posedFrame('chicken', { cower: 1 });
    if (rest === undefined || posed === undefined) return;
    expect(jointOf(posed, 'head').y - jointOf(rest, 'head').y).toBeLessThan(-0.005);
  });
});

describe('the hurt pose on every shipped quadruped', () => {
  it.each(QUADRUPEDS)(
    '%s lifts the favored front paw and keeps its tail off the ground',
    (species) => {
      const rest = skeletonOf(species);
      const posed = posedFrame(species, { cower: 1, limp: 1, leg: 'fl' });
      if (rest === undefined || posed === undefined) return;
      const paw = POSE_RIGS[species].front.L[2];
      const other = POSE_RIGS[species].front.R[2];
      expect(jointOf(posed, paw).y).toBeGreaterThan(jointOf(rest, paw).y + 0.01);
      expect(jointOf(posed, other).distance(jointOf(rest, other))).toBeLessThan(1e-6);
      for (const bone of POSE_RIGS[species].tail) {
        expect(jointOf(posed, bone).y, bone).toBeGreaterThan(0.01);
      }
      // The head goes down, never up.
      expect(jointOf(posed, 'head').y).toBeLessThanOrEqual(jointOf(rest, 'head').y + 1e-6);
    },
  );
});

describe('the hurt pose turns', () => {
  it('turns nothing at rest', () => {
    const input = createPoseInput();
    expect(isRestPose(input)).toBe(true);
    const pose = hurtPose(POSE_RIGS.dog, input, new HurtPose(POSE_RIGS.dog));
    for (const turn of pose.turns) {
      expect(turn.pitch).toBe(0);
      expect(turn.roll).toBe(0);
    }
  });

  it('lowers the head, lays the ears back, and tucks the tail of a cowering dog', () => {
    const pose = hurtPose(
      POSE_RIGS.dog,
      { ...createPoseInput(), cower: 1 },
      new HurtPose(POSE_RIGS.dog),
    );
    expect(pose.of('neck1')?.pitch).toBeGreaterThan(0);
    expect(pose.of('ear.L')?.pitch).toBeLessThan(0);
    expect(pose.of('tail1')?.pitch).toBe(-125);
    expect(pose.of('tail5')?.pitch).toBe(-45);
    // Half cowed, the curl is mostly straightened already while the root is half down.
    const half = hurtPose(
      POSE_RIGS.dog,
      { ...createPoseInput(), cower: 0.5 },
      new HurtPose(POSE_RIGS.dog),
    );
    expect(half.of('tail1')?.pitch).toBe(-62.5);
    expect(half.of('tail2')?.pitch).toBeCloseTo(-33.75, 9);
  });

  it('holds up only the favored leg, and nods with the stride while walking', () => {
    const rig = POSE_RIGS.dog;
    const stand = hurtPose(rig, { ...createPoseInput(), limp: 1, leg: 'fr' }, new HurtPose(rig));
    expect(stand.of('hand.R')?.pitch).toBeGreaterThan(25);
    expect(stand.of('forearm.R')?.pitch).toBeGreaterThan(35);
    expect(stand.of('hand.L')?.pitch).toBe(0);
    expect(stand.of('head')?.pitch).toBe(0);
    const up = hurtPose(
      rig,
      { ...createPoseInput(), limp: 1, leg: 'fr', moving: true, gait: 0.25 },
      new HurtPose(rig),
    );
    const down = hurtPose(
      rig,
      { ...createPoseInput(), limp: 1, leg: 'fr', moving: true, gait: 0.75 },
      new HurtPose(rig),
    );
    expect(up.of('head')?.pitch).toBeLessThan(0);
    expect(down.of('head')?.pitch).toBeGreaterThan(0);
  });

  it('flutters a bird wing pair in mirror and moves no leg', () => {
    const rig = POSE_RIGS.chicken;
    const pose = hurtPose(rig, { ...createPoseInput(), flutter: 1, time: 0.02 }, new HurtPose(rig));
    const left = pose.of('upperarm.L');
    expect(left?.roll).toBeGreaterThan(0);
    expect(left?.yaw).toBeLessThan(0);
    expect(pose.of('upperarm.R')?.roll).toBeCloseTo(-(left?.roll ?? 0), 9);
    expect(pose.of('upperarm.R')?.yaw).toBeCloseTo(-(left?.yaw ?? 0), 9);
    expect(pose.of('thigh.L')?.pitch).toBe(0);
  });

  it('knows a rig for every species', () => {
    for (const rig of Object.values(POSE_RIGS)) expect(rig.head).toBe('head');
  });
});
