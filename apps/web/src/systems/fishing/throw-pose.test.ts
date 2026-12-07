import { GraphNode, Vec3 } from 'playcanvas';
import { afterEach, describe, expect, it } from 'vitest';

import type { ToolClass } from '@deeppull/game-data';

import { resetFishing, useFishingStore } from './fishing-store.ts';
import { backSwingSeconds, releaseSeconds } from './throw-motion.ts';
import { THROW_BONES, poseThrow } from './throw-pose.ts';

/**
 * A stand-in skeleton with the bones the swing turns, posed like `fish_ready` (the model faces
 * +Z with Y up and his left on +X): the right upper arm hangs from the shoulder, the forearm
 * points forward from the elbow, the fist in front of the right hip.
 */
function angler() {
  const root = new GraphNode('root');
  const node = (name: string, parent: GraphNode, x: number, y: number, z: number) => {
    const bone = new GraphNode(name);
    parent.addChild(bone);
    bone.setLocalPosition(x, y, z);
    return bone;
  };
  const [lower, middle, chest] = THROW_BONES.spine;
  const spine = node(lower, root, 0, 1, 0);
  const spine1 = node(middle, spine, 0, 0.12, 0);
  const spine2 = node(chest, spine1, 0, 0.12, 0);
  node(THROW_BONES.neck, spine2, 0, 0.16, 0);
  const upper = node(THROW_BONES.upper, spine2, -0.18, 0.1, 0);
  const fore = node(THROW_BONES.fore, upper, 0, -0.28, 0);
  const hand = node(THROW_BONES.hand, fore, 0, 0, 0.26);
  return { root, spine, upper, fore, hand };
}

function fishWith(tool: ToolClass): void {
  useFishingStore.getState().enter(1, 0);
  useFishingStore.getState().setGear({ tool, level: 1 });
}

function throwAt(distance: number, tool: ToolClass = 1): void {
  useFishingStore.getState().setCast({
    lakeId: 1,
    cell: 13,
    landing: { x: 0, z: distance },
    startedAt: 1_000,
    distance,
    tool,
    phase: 'preparing',
    reached: { preparing: 1_000 },
    view: undefined,
    failure: undefined,
  });
}

/** A throw pressed at `at` milliseconds, not yet taken up as a cast. */
function requestAt(distance: number, at: number): void {
  useFishingStore.getState().requestThrow({
    aim: { heading: 0, distance },
    cell: 13,
    landing: { x: 0, z: distance },
    at,
  });
}

const handAt = (hand: GraphNode) => new Vec3().copy(hand.getPosition());

describe('the throw on the figure', () => {
  afterEach(() => {
    resetFishing();
  });

  it('leaves the clip alone while the angler only holds the magnet', () => {
    const { root, hand } = angler();
    fishWith(1);
    const before = handAt(hand);
    poseThrow(root, 0);
    expect(handAt(hand).distance(before)).toBeLessThan(1e-6);
  });

  it('swings the straightened arm back first from the press of the throw button', () => {
    const { root, upper, hand } = angler();
    fishWith(1);
    const shoulder = handAt(upper);
    const before = handAt(hand);
    requestAt(12, 500);
    poseThrow(root, 500 + backSwingSeconds(12) * 1_000);
    const after = handAt(hand);
    expect(after.z).toBeLessThan(before.z - 0.1);
    // The elbow opened: the fist is further from the shoulder.
    expect(after.distance(shoulder)).toBeGreaterThan(before.distance(shoulder) + 0.05);
  });

  it('brings the arm back, then up in front at the release, further up for a long throw', () => {
    const lob = angler();
    fishWith(1);
    throwAt(3);
    const shoulder = handAt(lob.upper);
    poseThrow(lob.root, 1_000 + backSwingSeconds(3) * 1_000);
    expect(handAt(lob.hand).z).toBeLessThan(shoulder.z);

    const short = angler();
    poseThrow(short.root, 1_000 + (releaseSeconds(3) - 0.002) * 1_000);
    const lobRelease = handAt(short.hand);
    expect(lobRelease.z).toBeGreaterThan(shoulder.z + 0.2);

    resetFishing();
    fishWith(1);
    throwAt(40);
    const long = angler();
    poseThrow(long.root, 1_000 + (releaseSeconds(40) - 0.002) * 1_000);
    const fullRelease = handAt(long.hand);
    expect(fullRelease.y).toBeGreaterThan(lobRelease.y + 0.15);
    // A full swing turns the chest into the throw: the right shoulder comes forward.
    expect(handAt(long.upper).z).toBeGreaterThan(shoulder.z + 0.01);
  });

  it('never turns a bone further when the clip did not pose it again', () => {
    const { root, spine, upper } = angler();
    fishWith(1);
    requestAt(12, 0);
    poseThrow(root, 200);
    const spineOnce = spine.getLocalRotation().clone();
    const armOnce = upper.getLocalRotation().clone();
    poseThrow(root, 200);
    expect(spine.getLocalRotation().equalsApprox(spineOnce, 1e-6)).toBe(true);
    expect(upper.getLocalRotation().equalsApprox(armOnce, 1e-6)).toBe(true);
  });

  it('leaves the crane to its levers', () => {
    const { root, hand } = angler();
    fishWith(4);
    throwAt(10, 4);
    const before = handAt(hand);
    poseThrow(root, 1_000 + 300);
    expect(handAt(hand).distance(before)).toBeLessThan(1e-6);
  });
});
