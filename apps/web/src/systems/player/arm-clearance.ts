import { MathUtils, Quaternion, Vector3, type Object3D } from 'three';

import type { PlayerClip } from './player-clips.ts';

/**
 * The arm pose while a vest is worn (developer decision, open world plan Task 4 follow-ups):
 * every clip of the player keeps the lower upper arm 2.5 cm off the shirt, which is not enough
 * for a vest over it, so while a vest is worn each upper arm turns away from the torso about
 * its shoulder joint, after the clip has posed it. The forearm and the hand follow as its
 * children. Presentation only.
 */

/** The upper arm and elbow bones of each side, by their glTF names. */
export const ARM_BONES = {
  left: { upper: 'mixamorig:LeftArm', lower: 'mixamorig:LeftForeArm' },
  right: { upper: 'mixamorig:RightArm', lower: 'mixamorig:RightForeArm' },
} as const;

export type ArmSide = keyof typeof ARM_BONES;

/**
 * The side of the player's body each arm hangs on, in the frame of the model (glTF axes: the
 * player faces +Z with Y up, so the left arm is on +X).
 */
export const OUTWARD_X: Readonly<Record<ArmSide, 1 | -1>> = { left: 1, right: -1 };

/**
 * Degrees each upper arm turns away from the torso per clip while a vest is worn: the larger
 * of the two vests' needs (`fishing-vest`, `hi-vis-vest`). Measured on 2026-12-04 after the
 * player's arms were lowered to hang naturally, on every second frame of every clip with the
 * turn applied the way `poseArmsClear` applies it: idle 14 and 8, disappointed 12 and 8,
 * celebrate 0 and 8, the strains 25 and 28, crane 25 and 25, winch 28 and 25, reel 32 and 36,
 * detector sweep 28 and 32, cast 32 and more than 40. In the walk and the jog no turn up to 40
 * degrees clears either vest: the armhole edge meets the upper arm next to the shoulder joint,
 * where the turn barely moves it, so those two keep a light turn until the vests' armholes are
 * refitted. The cast keeps the fishing vest's 32, short of the hi-vis vest's need.
 */
export const VEST_ARM_DEGREES: Readonly<Record<PlayerClip, number>> = {
  idle: 14,
  walk: 18,
  jog: 18,
  cast: 32,
  reel: 36,
  strain_almost: 28,
  strain_heavy: 28,
  strain_immovable: 28,
  winch: 28,
  crane: 25,
  detector_sweep: 32,
  celebrate: 8,
  disappointed: 12,
};

/** The vest angle of a clip in radians, 0 without a vest. */
export function vestArmAngle(clip: PlayerClip, vest: boolean): number {
  return vest ? MathUtils.degToRad(VEST_ARM_DEGREES[clip]) : 0;
}

// Scratch values: one player is posed at a time.
const AXIS = new Vector3();
const SHOULDER = new Vector3();
const ELBOW = new Vector3();
const OUTWARD = new Vector3();
const ROTATION = new Quaternion();
const PARENT = new Quaternion();
const ROOT = new Quaternion();
const TURN = new Quaternion();

/**
 * The rotation that turns an arm along `armDirection` by `angle` toward `outward`, about the
 * axis square to both: whether the arm hangs, reaches forward, or is raised, its elbow moves
 * away from the body's middle. An arm that already points straight out, or straight in, has no
 * such axis and is left alone (the identity).
 */
export function abductionRotation(
  armDirection: Vector3,
  outward: Vector3,
  angle: number,
  target: Quaternion = new Quaternion(),
): Quaternion {
  AXIS.crossVectors(armDirection, outward);
  if (AXIS.lengthSq() < 1e-8 || angle === 0) return target.identity();
  return target.setFromAxisAngle(AXIS.normalize(), angle);
}

/**
 * Turns a bone by a rotation given in world axes, about its own origin (the joint): the
 * rotation is taken into the frame of the bone's parent and applied before the bone's own.
 * The world matrices of the bone's ancestors must be current.
 */
export function rotateInWorld(bone: Object3D, worldRotation: Quaternion): void {
  if (bone.parent === null) {
    bone.quaternion.premultiply(worldRotation);
    return;
  }
  bone.parent.getWorldQuaternion(PARENT);
  // parent^-1 * R * parent, then the bone's own rotation.
  ROTATION.copy(PARENT).invert().multiply(worldRotation).multiply(PARENT);
  bone.quaternion.premultiply(ROTATION);
}

/** The bones of one arm. */
export interface ArmBones {
  readonly upper: Object3D;
  readonly lower: Object3D;
}

/**
 * Turns both upper arms away from the torso by `angle` radians. `root` is the model's root: its
 * world rotation says where the player's sides are. The world matrices of the arms and their
 * ancestors must be current (the clip was just applied and the model updated).
 */
export function poseArmsClear(
  root: Object3D,
  arms: Readonly<Record<ArmSide, ArmBones>>,
  angle: number,
): void {
  if (angle === 0) return;
  root.getWorldQuaternion(ROOT);
  for (const side of ['left', 'right'] as const) {
    const { upper, lower } = arms[side];
    upper.getWorldPosition(SHOULDER);
    lower.getWorldPosition(ELBOW);
    const direction = ELBOW.sub(SHOULDER);
    OUTWARD.set(OUTWARD_X[side], 0, 0).applyQuaternion(ROOT);
    rotateInWorld(upper, abductionRotation(direction, OUTWARD, angle, TURN));
  }
}
