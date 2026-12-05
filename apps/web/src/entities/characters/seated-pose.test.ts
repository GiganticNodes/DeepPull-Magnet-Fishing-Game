import { readFileSync } from 'node:fs';
import path from 'node:path';

import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { GraphNode, Quat } from 'playcanvas';
import { beforeAll, describe, expect, it } from 'vitest';

import { parseGlb, type GltfJson } from '../../assets/glb-geometry.ts';
import { modelSlotOf, type ModelSlotId } from '../../assets/manifest.ts';
import { seatReach } from '../../systems/traffic/occupants.ts';
import {
  BONE_PREFIX,
  applyBoneRotations,
  boneRotations,
  reachArm,
  twoBoneReach,
  type Point,
} from './seated-pose.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

interface ClipJson {
  readonly name?: string;
  readonly channels: readonly {
    readonly sampler: number;
    readonly target: { readonly node?: number; readonly path: string };
  }[];
  readonly samplers: readonly { readonly output: number }[];
}

function fileOf(slot: ModelSlotId): Uint8Array {
  return new Uint8Array(readFileSync(path.join(PUBLIC, modelSlotOf(slot).path)));
}

/** The node tree of a GLB as PlayCanvas graph nodes under one root, in the file's rest pose. */
function rigOf(file: Uint8Array): { root: GraphNode; json: GltfJson; nodes: GraphNode[] } {
  const { json } = parseGlb(file);
  const nodes = (json.nodes ?? []).map((node) => {
    const made = new GraphNode(node.name ?? '');
    const [tx = 0, ty = 0, tz = 0] = node.translation ?? [];
    const [rx = 0, ry = 0, rz = 0, rw = 1] = node.rotation ?? [];
    const [sx = 1, sy = 1, sz = 1] = node.scale ?? [];
    made.setLocalPosition(tx, ty, tz);
    made.setLocalRotation(rx, ry, rz, rw);
    made.setLocalScale(sx, sy, sz);
    return made;
  });
  for (const [index, node] of (json.nodes ?? []).entries()) {
    for (const child of node.children ?? []) {
      const childNode = nodes[child];
      if (childNode !== undefined) nodes[index]?.addChild(childNode);
    }
  }
  const root = new GraphNode('root');
  for (const index of json.scenes?.[json.scene ?? 0]?.nodes ?? []) {
    const node = nodes[index];
    if (node !== undefined) root.addChild(node);
  }
  return { root, json, nodes };
}

/** The first key of every rotation of a clip, put on the rig's nodes. */
function poseFirstKeys(file: Uint8Array, clip: string, nodes: readonly GraphNode[]): void {
  const reader = parseGlb(file);
  const json = reader.json as GltfJson & { readonly animations?: readonly ClipJson[] };
  const animation = json.animations?.find((entry) => entry.name === clip);
  if (animation === undefined) throw new Error(`No clip ${clip}.`);
  for (const channel of animation.channels) {
    if (channel.target.path !== 'rotation' || channel.target.node === undefined) continue;
    const sampler = animation.samplers[channel.sampler];
    if (sampler === undefined) continue;
    const { data } = reader.accessor(sampler.output);
    nodes[channel.target.node]?.setLocalRotation(
      data[0] ?? 0,
      data[1] ?? 0,
      data[2] ?? 0,
      data[3] ?? 1,
    );
  }
}

function pointOf(node: GraphNode | null): Point {
  if (node === null) throw new Error('No such bone.');
  const { x, y, z } = node.getPosition();
  return { x, y, z };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function bone(root: GraphNode, name: string): GraphNode {
  const node = root.findByName(`${BONE_PREFIX}${name}`);
  if (node === null) throw new Error(`No bone ${name}.`);
  return node;
}

describe('two bone reach', () => {
  const shoulder = { x: 0, y: 0, z: 0 };
  const elbow = { x: 0, y: -0.3, z: 0 };
  const wrist = { x: 0, y: -0.55, z: 0 };

  it('puts the wrist on a target in reach and keeps both bone lengths', () => {
    const target = { x: 0.1, y: -0.2, z: 0.3 };
    const solved = twoBoneReach(shoulder, elbow, wrist, target);
    expect(distance(solved.wrist, target)).toBeLessThan(1e-9);
    expect(distance(solved.elbow, shoulder)).toBeCloseTo(0.3, 9);
    expect(distance(solved.wrist, solved.elbow)).toBeCloseTo(0.25, 9);
  });

  it('bends the elbow to the side it already bent to', () => {
    const bent = { x: 0.05, y: -0.25, z: -0.1 };
    const target = { x: 0, y: 0, z: 0.4 };
    const solved = twoBoneReach(shoulder, bent, { x: 0, y: -0.2, z: 0.2 }, target);
    // The target lies along +Z: the elbow stays below the line, as it was.
    expect(solved.elbow.y).toBeLessThan(0);
  });

  it('stretches toward a target out of reach without locking straight', () => {
    const target = { x: 0, y: 0, z: 2 };
    const solved = twoBoneReach(shoulder, elbow, wrist, target);
    expect(solved.wrist.z).toBeCloseTo(0.55 * 0.98, 9);
    expect(solved.wrist.x).toBeCloseTo(0, 9);
    expect(distance(solved.elbow, shoulder)).toBeCloseTo(0.3, 9);
  });
});

describe('seated pose across rigs', () => {
  let drive: Map<string, Quat>;
  let playerRoot: GraphNode;

  beforeAll(async () => {
    await MeshoptDecoder.ready;
    const file = fileOf('player');
    const player = rigOf(file);
    poseFirstKeys(file, 'drive', player.nodes);
    playerRoot = player.root;
    drive = boneRotations(player.root);
  });

  it('reads a rotation for every bone of the shared rig', () => {
    expect(drive.size).toBe(52);
  });

  it.each(['merchant', 'mechanic', 'kid', 'angler'] as const)(
    'seats %s like the player, its own bones keeping their lengths',
    (slot) => {
      const { root } = rigOf(fileOf(slot));
      const before = distance(pointOf(bone(root, 'LeftArm')), pointOf(bone(root, 'LeftForeArm')));
      const thigh = distance(pointOf(bone(root, 'LeftUpLeg')), pointOf(bone(root, 'LeftLeg')));
      applyBoneRotations(root, drive);
      for (const [name, rotation] of drive) {
        const posed = root.findByName(name)?.getRotation() ?? new Quat();
        expect(Math.abs(posed.dot(rotation)), name).toBeGreaterThan(0.9999);
      }
      expect(
        distance(pointOf(bone(root, 'LeftArm')), pointOf(bone(root, 'LeftForeArm'))),
      ).toBeCloseTo(before, 6);
      // Seated: the knees ahead of the hips at about their height, the head above.
      const hips = pointOf(bone(root, 'Hips'));
      const knee = pointOf(bone(root, 'LeftLeg'));
      expect(knee.z - hips.z).toBeGreaterThan(thigh * 0.75);
      expect(Math.abs(knee.y - hips.y)).toBeLessThan(thigh * 0.5);
      expect(pointOf(bone(root, 'Head')).y - hips.y).toBeGreaterThan(0.35);
    },
  );

  it('puts the hands of a driver on the rim of the wheel of each car', () => {
    for (const car of ['ambient-car-1', 'ambient-car-2', 'ambient-car-3'] as const) {
      const { root } = rigOf(fileOf('merchant'));
      applyBoneRotations(root, drive);
      const hips = pointOf(bone(root, 'Hips'));
      const shoulder = pointOf(bone(root, 'LeftArm')).y - hips.y;
      const reach = seatReach(car, 'driver', { crown: shoulder + 0.32, shoulder });
      for (const [index, side] of (['Left', 'Right'] as const).entries()) {
        const offset = reach.targets[index];
        if (offset === undefined) throw new Error('No target.');
        const target = { x: hips.x + offset.x, y: hips.y + offset.y, z: hips.z + offset.z };
        const hand = bone(root, `${side}Hand`);
        const grip = hand.getRotation().clone();
        expect(reachArm(root, side, target)).toBe(true);
        // Within 3 cm: a short arm stretches to `MAX_STRETCH` of its length and no further.
        expect(distance(pointOf(hand), target), `${car} ${side}`).toBeLessThan(0.03);
        expect(Math.abs(hand.getRotation().dot(grip))).toBeGreaterThan(0.9999);
        // The elbow hangs, never up like a wing over both the shoulder and the hand.
        const elbow = pointOf(bone(root, `${side}ForeArm`)).y;
        const shoulderY = pointOf(bone(root, `${side}Arm`)).y;
        expect(elbow, `${car} ${side}`).toBeLessThan(Math.max(shoulderY, target.y));
      }
    }
  });

  it('leaves the source rig as it was', () => {
    expect(boneRotations(playerRoot).size).toBe(52);
  });
});
