import { GraphNode, Mat4, Quat, Vec3 } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { DEG_TO_RAD } from '../../engine/math/scalar.ts';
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

/** A rotation of `radians` about a unit axis, as three's `setFromAxisAngle`. */
function axisAngle(axis: Vec3, radians: number): Quat {
  const sine = Math.sin(radians / 2);
  return new Quat(axis.x * sine, axis.y * sine, axis.z * sine, Math.cos(radians / 2));
}

/** The angle between two rotations, in radians (three's `Quaternion.angleTo`). */
function angleBetween(a: Quat, b: Quat): number {
  const dot = Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);
  return 2 * Math.acos(Math.min(1, dot));
}

/** The angle between two directions, in radians (three's `Vector3.angleTo`). */
function angleTo(a: Vec3, b: Vec3): number {
  const cos = a.dot(b) / Math.sqrt(a.lengthSq() * b.lengthSq());
  return Math.acos(Math.min(1, Math.max(-1, cos)));
}

/**
 * A torso with two arms like the player's: the model faces +Z, the left shoulder on +X. The
 * shoulder bones carry a turn of their own, as Mixamo bones do, so the parent frame is not the
 * model frame.
 */
function torso(heading = 0): {
  readonly root: GraphNode;
  readonly arms: Record<ArmSide, ArmBones>;
} {
  const root = new GraphNode('root');
  root.setLocalRotation(axisAngle(Vec3.UP, heading));
  root.setLocalPosition(4, 0, -2);
  const spine = new GraphNode('spine');
  spine.setLocalPosition(0, 1.2, 0);
  root.addChild(spine);
  const arm = (x: number): ArmBones => {
    const shoulder = new GraphNode('shoulder');
    shoulder.setLocalPosition(x, 0.2, -0.05);
    shoulder.setLocalRotation(axisAngle(new Vec3(0.3, 1, 0.2).normalize(), 1.1));
    spine.addChild(shoulder);
    const upper = new GraphNode('upper');
    shoulder.addChild(upper);
    const lower = new GraphNode('lower');
    upper.addChild(lower);
    return { upper, lower };
  };
  const arms = { left: arm(0.17), right: arm(-0.17) };
  return { root, arms };
}

/** Points an upper arm along a direction given in the model frame. */
function pointArm(
  root: GraphNode,
  { upper, lower }: ArmBones,
  direction: readonly [number, number, number],
): void {
  const modelDirection = new Vec3(...direction).normalize();
  const world = root.getRotation().transformVector(modelDirection, new Vec3());
  const parent = upper.parent?.getRotation().clone() ?? new Quat();
  // The elbow sits along the bone's local +Y.
  const local = parent.invert().transformVector(world, new Vec3());
  upper.setLocalRotation(new Quat().setFromDirections(Vec3.UP, local));
  lower.setLocalPosition(0, UPPER_ARM_METERS, 0);
}

/** A world point in the model frame. */
function inModel(root: GraphNode, world: Vec3): Vec3 {
  return new Mat4().copy(root.getWorldTransform()).invert().transformPoint(world, new Vec3());
}

/** Where the elbow sits in the model frame. */
function elbowInModel(root: GraphNode, { lower }: ArmBones): Vec3 {
  return inModel(root, lower.getPosition().clone());
}

function shoulderInModel(root: GraphNode, { upper }: ArmBones): Vec3 {
  return inModel(root, upper.getPosition().clone());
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
    const rotation = abductionRotation(new Vec3(0, -1, 0), new Vec3(1, 0, 0), 20 * DEG_TO_RAD);
    const turned = rotation.transformVector(new Vec3(0, -1, 0), new Vec3());
    expect(turned.x).toBeCloseTo(Math.sin(20 * DEG_TO_RAD), 6);
    expect(turned.z).toBeCloseTo(0, 6);
  });

  it('leaves an arm that points straight out alone', () => {
    const rotation = abductionRotation(new Vec3(1, 0, 0), new Vec3(1, 0, 0), 0.3);
    expect(rotation.equals(new Quat())).toBe(true);
    expect(abductionRotation(new Vec3(0, -1, 0), new Vec3(1, 0, 0), 0).w).toBe(1);
  });

  it('turns a bone by a world rotation whatever its parents turn', () => {
    const { arms } = torso(0.8);
    const before = arms.left.upper.getRotation().clone();
    const turn = axisAngle(new Vec3(0, 0, 1), 0.4);
    rotateInWorld(arms.left.upper, turn);
    const after = arms.left.upper.getRotation().clone();
    expect(angleBetween(after, new Quat().mul2(turn, before))).toBeCloseTo(0, 6);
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
            // By exactly the clip's angle about the shoulder, with the arm's length kept (to the
            // micrometer: PlayCanvas keeps world transforms in single precision).
            const shoulder = shoulderInModel(root, arms[side]);
            const from = before[side].clone().sub(shoulder);
            const to = after.clone().sub(shoulder);
            expect(to.length(), label).toBeCloseTo(UPPER_ARM_METERS, 5);
            expect(angleTo(from, to), label).toBeCloseTo(angle, 5);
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
    expect(elbowInModel(root, arms.left).distance(before)).toBeCloseTo(0, 9);
  });
});
