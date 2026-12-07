import { lakebedEntryByCode, type DirectItem } from '@deeppull/game-data';
import { GraphNode, Quat, Vec3 } from 'playcanvas';
import { afterEach, describe, expect, it } from 'vitest';

import type { CastView } from '../fishing-flow.ts';
import { resetFishing, useFishingStore, type FishingCast } from './fishing-store.ts';
import { HOLD_BONES, poseRopeHold } from './hold-pose.ts';
import {
  ELBOW_FLEX_MAX,
  ELBOW_FLEX_MIN,
  HOLD_POLE,
  SHOULDER_RAISE_MAX,
  WRIST_MAX,
  angleBetween,
  elbowToward,
} from './rope-hold.ts';
import { castStage, type CastProgress } from './rig-stage.ts';
import { FOLLOW_SECONDS } from './throw-motion.ts';
import { THROW_BONES, poseThrow } from './throw-pose.ts';

/**
 * A stand-in skeleton (the model faces +Z with Y up and his left on +X) posed like the worst of
 * the clips: the right arm of `fish_payout` reaching out to its full length with the elbow
 * locked straight and the hand bent 70 degrees down at the wrist, the left hand bent 60 degrees.
 */
function angler() {
  const root = new GraphNode('root');
  const node = (name: string, parent: GraphNode, x: number, y: number, z: number) => {
    const bone = new GraphNode(name);
    parent.addChild(bone);
    bone.setLocalPosition(x, y, z);
    return bone;
  };
  const [lower, middle, chest] = HOLD_BONES.spine;
  const spine = node(lower, root, 0, 1, 0);
  const spine1 = node(middle, spine, 0, 0.12, 0);
  const spine2 = node(chest, spine1, 0, 0.12, 0);
  node(THROW_BONES.neck, spine2, 0, 0.16, 0);
  const rUpper = node(HOLD_BONES.right.upper, spine2, -0.18, 0.1, 0);
  const rFore = node(HOLD_BONES.right.fore, rUpper, 0, -0.2, 0.2);
  const rHand = node(HOLD_BONES.right.hand, rFore, 0, -0.18, 0.18);
  const down = (115 * Math.PI) / 180;
  node(HOLD_BONES.right.knuckle, rHand, 0, -Math.sin(down) * 0.09, Math.cos(down) * 0.09);
  const lUpper = node(HOLD_BONES.left.upper, spine2, 0.18, 0.1, 0);
  const lFore = node(HOLD_BONES.left.fore, lUpper, 0, -0.28, 0);
  const lHand = node(HOLD_BONES.left.hand, lFore, 0, 0, 0.26);
  const bend = (60 * Math.PI) / 180;
  node(HOLD_BONES.left.knuckle, lHand, 0, -Math.sin(bend) * 0.09, Math.cos(bend) * 0.09);
  // The clip writes every bone every frame: its pose, to put back before each frame.
  const bones: GraphNode[] = [];
  root.forEach((bone) => {
    if (bone !== root) bones.push(bone);
  });
  const clip = bones.map((bone) => bone.getLocalRotation().clone());
  const replayClip = () => {
    bones.forEach((bone, index) => {
      bone.setLocalRotation(clip[index] ?? Quat.IDENTITY);
    });
  };
  return {
    root,
    replayClip,
    right: { upper: rUpper, fore: rFore, hand: rHand },
    left: { upper: lUpper, fore: lFore, hand: lHand },
  };
}

const item = lakebedEntryByCode(1) as DirectItem;
const CAUGHT: CastView = { kind: 'caught', entry: item, grams: item.grams, value: 3 };

/** A cast whose chain was fast: every phase reached soon after the throw, a catch at the end. */
function castWith(view: CastView | undefined): FishingCast {
  useFishingStore.getState().enter(1, 0);
  useFishingStore.getState().setGear({ tool: 1, level: 1 });
  const cast: FishingCast = {
    lakeId: 1,
    cell: 13,
    landing: { x: 0, z: 8 },
    startedAt: 1_000,
    distance: 8,
    tool: 1,
    phase: 'done',
    reached: { preparing: 1_000, pending: 1_100, confirmed: 1_200, decrypting: 1_300, done: 1_400 },
    view,
    failure: undefined,
  };
  useFishingStore.getState().setCast(cast);
  return cast;
}

const at = (bone: GraphNode) => {
  const p = bone.getPosition();
  return { x: p.x, y: p.y, z: p.z };
};
const minus = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => ({
  x: a.x - b.x,
  y: a.y - b.y,
  z: a.z - b.z,
});

/** The angles of the right arm as posed: elbow bend, elbow side, wrist bend, shoulder raise. */
function rightArm(rig: ReturnType<typeof angler>, knuckle: GraphNode) {
  const shoulder = at(rig.right.upper);
  const elbow = at(rig.right.fore);
  const wrist = at(rig.right.hand);
  const upper = minus(elbow, shoulder);
  const fore = minus(wrist, elbow);
  return {
    flex: angleBetween(upper, fore),
    toward: elbowToward(shoulder, elbow, wrist, HOLD_POLE),
    wrist: angleBetween(fore, minus(at(knuckle), wrist)),
    raise: angleBetween(upper, { x: 0, y: -1, z: 0 }),
  };
}

function knuckleOf(hand: GraphNode): GraphNode {
  const child = hand.children[0];
  if (child === undefined) throw new Error('no knuckle');
  return child;
}

describe('the hold of the rope on the figure', () => {
  afterEach(() => {
    resetFishing();
  });

  it('touches nothing while the player does not fish', () => {
    const rig = angler();
    const before = new Vec3().copy(rig.right.hand.getPosition());
    poseRopeHold(rig.root, 5_000);
    expect(rig.right.hand.getPosition().distance(before)).toBeLessThan(1e-9);
  });

  it('bends the locked arm of the clip into a natural hold while the magnet sinks', () => {
    const rig = angler();
    const cast = castWith(undefined);
    useFishingStore
      .getState()
      .setCast({ ...cast, phase: 'pending', reached: { preparing: 1_000 } });
    let now = 1_000;
    while (castStage(useFishingStore.getState().cast as CastProgress, now).stage !== 'sink') {
      now += 50;
    }
    rig.replayClip();
    const locked = rightArm(rig, knuckleOf(rig.right.hand));
    expect(locked.flex).toBeLessThan(ELBOW_FLEX_MIN);
    poseRopeHold(rig.root, now + 500);
    const held = rightArm(rig, knuckleOf(rig.right.hand));
    expect(held.flex).toBeGreaterThan((60 * Math.PI) / 180);
    expect(held.flex).toBeLessThan(ELBOW_FLEX_MAX + 1e-3);
    expect(held.toward).toBeGreaterThan(0.02);
    // The fist is at the waist in front of the right hip, below the shoulder.
    const wrist = at(rig.right.hand);
    expect(wrist.y).toBeLessThan(at(rig.right.upper).y - 0.2);
    expect(wrist.z).toBeGreaterThan(0.1);
    expect(wrist.x).toBeLessThan(0);
  });

  it('keeps every joint within its limits at every moment of a cast, with the throw on top', () => {
    const rig = angler();
    const cast = castWith(CAUGHT);
    const rightKnuckle = knuckleOf(rig.right.hand);
    const leftKnuckle = knuckleOf(rig.left.hand);
    const seen = new Set<string>();
    for (let now = 1_000; now < 16_000; now += 1_000 / 60) {
      const stage = castStage(cast, now).stage;
      seen.add(stage);
      rig.replayClip();
      poseRopeHold(rig.root, now);
      poseThrow(rig.root, now, false);
      const arm = rightArm(rig, rightKnuckle);
      // The throw straightens the elbow to its soft limit, never through it.
      expect(arm.flex).toBeLessThan(ELBOW_FLEX_MAX + 1e-3);
      expect(arm.raise).toBeLessThan(SHOULDER_RAISE_MAX);
      expect(arm.wrist).toBeLessThan(WRIST_MAX + 1e-3);
      const leftWrist = angleBetween(
        minus(at(rig.left.hand), at(rig.left.fore)),
        minus(at(leftKnuckle), at(rig.left.hand)),
      );
      expect(leftWrist).toBeLessThan(WRIST_MAX + 1e-3);
      if (stage === 'sink' || stage === 'flight') {
        // Held: bent the way an elbow bends, never locked or backward.
        if (castStage(cast, now).seconds > 0.45 || stage === 'sink') {
          expect(arm.flex).toBeGreaterThan(ELBOW_FLEX_MIN - 1e-3);
          expect(arm.toward).toBeGreaterThan(0);
        }
      }
    }
    for (const stage of ['throw', 'flight', 'sink', 'tighten', 'pull', 'surface', 'show']) {
      expect(seen.has(stage)).toBe(true);
    }
  });

  it('blends the hold in and out without a jump from one frame to the next', () => {
    const rig = angler();
    const cast = castWith(CAUGHT);
    let last: Vec3 | undefined;
    let swing = 0;
    let after = 0;
    for (let now = 1_000; now < 9_000; now += 1_000 / 60) {
      rig.replayClip();
      poseRopeHold(rig.root, now);
      poseThrow(rig.root, now, false);
      const { stage, seconds } = castStage(cast, now);
      const hand = new Vec3().copy(rig.right.hand.getPosition());
      if (last !== undefined && stage !== 'throw') {
        const step = hand.distance(last);
        if (stage === 'flight' && seconds < FOLLOW_SECONDS) swing = Math.max(swing, step);
        else after = Math.max(after, step);
      }
      last = hand;
    }
    // The follow-through starts at the release speed of the fist (under 5 m/s) and slows; after
    // it the hold settles and the pull clip takes over at a hand's pace (under 1.5 m/s).
    expect(swing).toBeLessThan(5 / 60);
    expect(after).toBeLessThan(1.5 / 60);
  });
});
