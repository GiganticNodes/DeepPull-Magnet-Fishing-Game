import { GraphNode, Vec3, type Quat } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import type { JumpPose } from './jump-motion.ts';
import { applyJumpPose, reachLeg } from './jump-pose.ts';

/**
 * A stand-in for the player model's skeleton: the Mixamo names the jump looks for, at a person's
 * proportions (1.75 m), facing +Z with his left on +X, standing on the root at y = 0.
 */
function skeleton(heading = 0): { root: GraphNode; bone: (name: string) => GraphNode } {
  const root = new GraphNode('root');
  root.setLocalEulerAngles(0, heading, 0);
  const add = (parent: GraphNode, name: string, x: number, y: number, z: number) => {
    const node = new GraphNode(`mixamorig:${name}`);
    node.setLocalPosition(x, y, z);
    parent.addChild(node);
    return node;
  };
  const hips = add(root, 'Hips', 0, 0.98, 0);
  const spine = add(hips, 'Spine', 0, 0.1, 0);
  const spine1 = add(spine, 'Spine1', 0, 0.12, 0);
  const spine2 = add(spine1, 'Spine2', 0, 0.14, 0);
  add(spine2, 'Neck', 0, 0.16, 0);
  for (const [side, x] of [
    ['Left', 1],
    ['Right', -1],
  ] as const) {
    const thigh = add(hips, `${side}UpLeg`, 0.09 * x, -0.06, 0);
    // The knee a little forward of the hip to ankle line, as a standing person's.
    const shin = add(thigh, `${side}Leg`, 0, -0.43, 0.012);
    const foot = add(shin, `${side}Foot`, 0, -0.41, -0.012);
    add(foot, `${side}ToeBase`, 0, -0.06, 0.13);
    const upper = add(spine2, `${side}Arm`, 0.19 * x, 0.12, 0);
    const fore = add(upper, `${side}ForeArm`, 0, -0.28, 0);
    add(fore, `${side}Hand`, 0, -0.25, 0);
  }
  const bone = (name: string) => {
    const found = root.findByName(`mixamorig:${name}`);
    if (found === null) throw new Error(name);
    return found;
  };
  return { root, bone };
}

function rest(): JumpPose {
  return {
    active: true,
    crouch: 0,
    tilt: 0,
    lean: 0,
    lift: 0,
    pin: 0,
    measure: false,
    toe: 0,
    pivot: 0,
    swing: 0,
    spread: 0,
    elbow: 0,
    holdGait: false,
    gaitBase: undefined,
  };
}

function at(node: GraphNode): Vec3 {
  return node.getPosition().clone();
}

/** Every bone's local transform, to compare a skeleton before and after. */
function snapshot(root: GraphNode): Map<string, { p: Vec3; r: Quat }> {
  const out = new Map<string, { p: Vec3; r: Quat }>();
  root.forEach((node) => {
    out.set(node.name, { p: node.getLocalPosition().clone(), r: node.getLocalRotation().clone() });
  });
  return out;
}

describe('the jump pose', () => {
  it('bends the knees forward with the feet planted where the clip put them', () => {
    for (const heading of [0, 70, 200]) {
      const { root, bone } = skeleton(heading);
      const ankles = ['Left', 'Right'].map((side) => at(bone(`${side}Foot`)));
      const hips = at(bone('Hips'));
      applyJumpPose(root, { ...rest(), crouch: 0.12, tilt: 0.1, lean: 0.25 });
      expect(hips.y - at(bone('Hips')).y).toBeCloseTo(0.12, 4);
      for (const [index, side] of ['Left', 'Right'].entries()) {
        const ankle = at(bone(`${side}Foot`));
        expect(ankle.distance(ankles[index] ?? ankle)).toBeLessThan(1e-3);
        // The knee goes forward of the hip and the ankle: forward is the root's +Z.
        const forward = root.getWorldTransform().getZ(new Vec3()).normalize();
        const knee = at(bone(`${side}Leg`));
        const hip = at(bone(`${side}UpLeg`));
        const mid = new Vec3().add2(hip, ankle).mulScalar(0.5);
        expect(new Vec3().sub2(knee, mid).dot(forward)).toBeGreaterThan(0.05);
      }
    }
  });

  it('keeps the bones their lengths', () => {
    const { root, bone } = skeleton();
    const length = (a: string, b: string) => at(bone(a)).distance(at(bone(b)));
    const thigh = length('LeftUpLeg', 'LeftLeg');
    const shin = length('LeftLeg', 'LeftFoot');
    applyJumpPose(root, { ...rest(), crouch: 0.2, lift: 0.1, toe: 0.4 });
    expect(length('LeftUpLeg', 'LeftLeg')).toBeCloseTo(thigh, 5);
    expect(length('LeftLeg', 'LeftFoot')).toBeCloseTo(shin, 5);
  });

  it('draws the feet up under the body in the air', () => {
    const { root, bone } = skeleton();
    const before = at(bone('LeftFoot'));
    applyJumpPose(root, { ...rest(), lift: 0.14 });
    expect(at(bone('LeftFoot')).y - before.y).toBeCloseTo(0.14, 3);
  });

  it('holds the feet on the push-off ground while the legs straighten, then lets them go', () => {
    const { root, bone } = skeleton();
    const ground = at(bone('LeftFoot')).y;
    // The wind-up measures the ground under the feet.
    applyJumpPose(root, { ...rest(), measure: true, crouch: 0.05 });
    // The body has left the ground 6 cm: the ankles stay down as far as the legs reach.
    root.setLocalPosition(0, 0.06, 0);
    applyJumpPose(root, { ...rest(), pin: 1, crouch: 0.03 });
    expect(at(bone('LeftFoot')).y).toBeLessThan(ground + 0.035);
    applyJumpPose(root, { ...rest(), pin: 0, crouch: 0 });
    expect(at(bone('LeftFoot')).y).toBeCloseTo(ground + 0.06, 3);
  });

  it('points the toes, rising onto the ball while it pivots', () => {
    const { root, bone } = skeleton();
    const ball = at(bone('LeftToeBase'));
    applyJumpPose(root, { ...rest(), toe: 0.4, pivot: 1 });
    // The heel and the ankle go up, the ball stays near the ground.
    expect(at(bone('LeftToeBase')).y - ball.y).toBeLessThan(0.02);
    expect(at(bone('LeftFoot')).y).toBeGreaterThan(at(bone('LeftToeBase')).y + 0.06);
  });

  it('swings the arms forward and up, out to the sides, and bends the elbows', () => {
    const { root, bone } = skeleton();
    const hand = at(bone('LeftHand'));
    applyJumpPose(root, { ...rest(), swing: 1, spread: 0.3, elbow: 0.4 });
    const moved = at(bone('LeftHand'));
    expect(moved.z - hand.z).toBeGreaterThan(0.3);
    expect(moved.y).toBeGreaterThan(hand.y + 0.2);
    expect(moved.x).toBeGreaterThan(hand.x);
    // The right hand goes out the other way.
    expect(at(bone('RightHand')).x).toBeLessThan(-0.19);
    const back = skeleton();
    applyJumpPose(back.root, { ...rest(), swing: -0.6 });
    expect(at(back.bone('LeftHand')).z).toBeLessThan(-0.2);
  });

  it('takes back what it wrote when the clip leaves a bone alone, and writes nothing at rest', () => {
    const { root } = skeleton();
    const before = snapshot(root);
    applyJumpPose(root, { ...rest(), crouch: 0.1, lift: 0.05, swing: 0.8, lean: 0.2, toe: 0.3 });
    applyJumpPose(root, { ...rest(), active: false });
    for (const [name, pose] of snapshot(root)) {
      const was = before.get(name);
      expect(was).toBeDefined();
      if (was === undefined) continue;
      expect(pose.p.distance(was.p)).toBeLessThan(1e-6);
      expect(Math.abs(pose.r.x - was.r.x) + Math.abs(pose.r.y - was.r.y)).toBeLessThan(1e-6);
      expect(Math.abs(pose.r.z - was.r.z) + Math.abs(pose.r.w - was.r.w)).toBeLessThan(1e-6);
    }
    // Twice in a row with the same pose (the clip not writing): no drift.
    applyJumpPose(root, { ...rest(), crouch: 0.1 });
    const once = snapshot(root);
    applyJumpPose(root, { ...rest(), crouch: 0.1 });
    for (const [name, pose] of snapshot(root)) {
      expect(pose.p.distance(once.get(name)?.p ?? pose.p)).toBeLessThan(1e-6);
    }
  });

  it('never writes NaN, even for a target on the hip or out of reach', () => {
    const { root, bone } = skeleton();
    applyJumpPose(root, {
      ...rest(),
      crouch: Number.NaN,
      lift: Number.POSITIVE_INFINITY,
      toe: Number.NaN,
      swing: Number.NaN,
    });
    const leg = { thigh: bone('LeftUpLeg'), shin: bone('LeftLeg'), foot: bone('LeftFoot') };
    reachLeg(leg, at(bone('LeftUpLeg')), new Vec3(0, 0, 1));
    reachLeg(leg, new Vec3(0, -10, 0), new Vec3(0, 0, 1));
    root.forEach((node) => {
      const p = node.getPosition();
      const r = node.getRotation();
      for (const value of [p.x, p.y, p.z, r.x, r.y, r.z, r.w]) {
        expect(Number.isFinite(value)).toBe(true);
      }
    });
  });
});
