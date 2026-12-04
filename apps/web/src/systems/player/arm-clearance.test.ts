import { Bone, Group, MathUtils, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';

import {
  VEST_ARM_DEGREES,
  abductionRotation,
  poseArmsClear,
  rotateInWorld,
  vestArmAngle,
  type ArmBones,
  type ArmSide,
} from './arm-clearance.ts';
import { PLAYER_CLIPS } from './player-clips.ts';

const UPPER_ARM_METERS = 0.233;

/**
 * A torso with two arms like the player's: the model faces +Z, the left shoulder on +X. The
 * shoulder bones carry a turn of their own, as Mixamo bones do, so the parent frame is not the
 * model frame.
 */
function torso(heading = 0): {
  readonly root: Group;
  readonly arms: Record<ArmSide, ArmBones>;
} {
  const root = new Group();
  root.rotation.y = heading;
  root.position.set(4, 0, -2);
  const spine = new Bone();
  spine.position.set(0, 1.2, 0);
  root.add(spine);
  const arm = (x: number): ArmBones => {
    const shoulder = new Bone();
    shoulder.position.set(x, 0.2, -0.05);
    shoulder.quaternion.setFromAxisAngle(new Vector3(0.3, 1, 0.2).normalize(), 1.1);
    spine.add(shoulder);
    const upper = new Bone();
    shoulder.add(upper);
    const lower = new Bone();
    upper.add(lower);
    return { upper, lower };
  };
  const arms = { left: arm(0.17), right: arm(-0.17) };
  root.updateMatrixWorld(true);
  return { root, arms };
}

/** Points an upper arm along a direction given in the model frame. */
function pointArm(
  root: Group,
  { upper, lower }: ArmBones,
  direction: readonly [number, number, number],
): void {
  root.updateMatrixWorld(true);
  const modelDirection = new Vector3(...direction).normalize();
  const world = modelDirection.applyQuaternion(root.getWorldQuaternion(new Quaternion()));
  const parent = upper.parent?.getWorldQuaternion(new Quaternion()) ?? new Quaternion();
  // The elbow sits along the bone's local +Y.
  const local = world.clone().applyQuaternion(parent.clone().invert());
  upper.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), local);
  lower.position.set(0, UPPER_ARM_METERS, 0);
  root.updateMatrixWorld(true);
}

/** Where the elbow sits in the model frame. */
function elbowInModel(root: Group, { lower }: ArmBones): Vector3 {
  root.updateMatrixWorld(true);
  return root.worldToLocal(lower.getWorldPosition(new Vector3()));
}

function shoulderInModel(root: Group, { upper }: ArmBones): Vector3 {
  return root.worldToLocal(upper.getWorldPosition(new Vector3()));
}

/** Arm directions of the clips, in the model frame (left arm; the right one is mirrored). */
const POSES: Readonly<Record<string, readonly [number, number, number]>> = {
  hanging: [0.1, -1, 0],
  'reaching forward and in': [-0.2, -0.6, 0.8],
  raised: [0.2, 1, 0.1],
};

describe('vest arm angles', () => {
  it('turns the arms only while a vest is worn', () => {
    for (const clip of PLAYER_CLIPS) expect(vestArmAngle(clip, false)).toBe(0);
  });

  it('stays in the range the worn checks measured', () => {
    for (const clip of PLAYER_CLIPS) {
      expect(VEST_ARM_DEGREES[clip], clip).toBeGreaterThanOrEqual(8);
      expect(VEST_ARM_DEGREES[clip], clip).toBeLessThanOrEqual(36);
    }
  });
});

describe('abduction', () => {
  it('turns a hanging left arm out to +X about the forward axis', () => {
    const rotation = abductionRotation(
      new Vector3(0, -1, 0),
      new Vector3(1, 0, 0),
      MathUtils.degToRad(20),
    );
    const turned = new Vector3(0, -1, 0).applyQuaternion(rotation);
    expect(turned.x).toBeCloseTo(Math.sin(MathUtils.degToRad(20)), 6);
    expect(turned.z).toBeCloseTo(0, 6);
  });

  it('leaves an arm that points straight out alone', () => {
    const rotation = abductionRotation(new Vector3(1, 0, 0), new Vector3(1, 0, 0), 0.3);
    expect(rotation.equals(new Quaternion())).toBe(true);
    expect(abductionRotation(new Vector3(0, -1, 0), new Vector3(1, 0, 0), 0).w).toBe(1);
  });

  it('turns a bone by a world rotation whatever its parents turn', () => {
    const { root, arms } = torso(0.8);
    const before = arms.left.upper.getWorldQuaternion(new Quaternion());
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.4);
    rotateInWorld(arms.left.upper, turn);
    root.updateMatrixWorld(true);
    const after = arms.left.upper.getWorldQuaternion(new Quaternion());
    expect(after.angleTo(turn.clone().multiply(before))).toBeCloseTo(0, 6);
  });
});

describe('vest arm pose per clip', () => {
  for (const clip of PLAYER_CLIPS) {
    it(`turns both arms of ${clip} away from the torso by its angle`, () => {
      const angle = vestArmAngle(clip, true);
      for (const [pose, direction] of Object.entries(POSES)) {
        for (const heading of [0, 2.1]) {
          const { root, arms } = torso(heading);
          pointArm(root, arms.left, direction);
          pointArm(root, arms.right, [-direction[0], direction[1], direction[2]]);
          const before = {
            left: elbowInModel(root, arms.left),
            right: elbowInModel(root, arms.right),
          };
          poseArmsClear(root, arms, angle);
          for (const side of ['left', 'right'] as const) {
            const after = elbowInModel(root, arms[side]);
            const outward = side === 'left' ? 1 : -1;
            const label = `${clip}, ${pose}, ${side}, heading ${heading}`;
            // The elbow moves out, away from the middle of the body.
            expect(after.x * outward, label).toBeGreaterThan(before[side].x * outward + 0.01);
            // By exactly the clip's angle about the shoulder, with the arm's length kept.
            const shoulder = shoulderInModel(root, arms[side]);
            const from = before[side].clone().sub(shoulder);
            const to = after.clone().sub(shoulder);
            expect(to.length(), label).toBeCloseTo(UPPER_ARM_METERS, 6);
            expect(from.angleTo(to), label).toBeCloseTo(angle, 6);
          }
        }
      }
    });
  }

  it('changes nothing without a vest', () => {
    const { root, arms } = torso();
    pointArm(root, arms.left, [0.1, -1, 0]);
    const before = elbowInModel(root, arms.left);
    poseArmsClear(root, arms, vestArmAngle('walk', false));
    expect(elbowInModel(root, arms.left).distanceTo(before)).toBeCloseTo(0, 9);
  });
});
