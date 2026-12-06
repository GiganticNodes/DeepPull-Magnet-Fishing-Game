import { Quat, Vec3, type GraphNode } from 'playcanvas';

import { DEG_TO_RAD } from '../../engine/math/scalar.ts';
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
 * of the two vests' needs (`fishing-vest`, `hi-vis-vest`). Measured on 2026-12-04 after both
 * vests' armholes were refitted to the swept, turned upper arm with a side opening under the
 * armpit (`_pipeline/wearables_vest.py`), on every second frame of every clip with the turn
 * applied the way `poseArmsClear` applies it, the smallest turn with no contact (fishing and
 * hi-vis): idle 14 and 8, jog 16 and 12, cast 16 and 18, disappointed 14 and 10, celebrate 8
 * and 8, the strains 25 and 28, crane 25 and 25, winch 28 and 25, reel 32 and 36, detector sweep
 * 28 and 28. The walk clears neither vest up to 36 degrees (18 and 12 contacts there): its arm
 * swing meets the front panel beside the armhole, which stays closed for the vest's front, so
 * the walk keeps a light turn.
 */
export const VEST_ARM_DEGREES: Readonly<Record<PlayerClip, number>> = {
  idle: 14,
  walk: 18,
  jog: 16,
  cast: 18,
  reel: 36,
  strain_almost: 28,
  strain_heavy: 28,
  strain_immovable: 28,
  winch: 28,
  crane: 25,
  detector_sweep: 28,
  celebrate: 8,
  disappointed: 14,
  // The driver's hands on the wheel and the door handle: the reel's forward reach, not measured.
  drive: 25,
  enter_vehicle: 25,
  exit_vehicle: 25,
  enter_pickup: 25,
  exit_pickup: 25,
  enter_truck: 25,
  exit_truck: 25,
  shuffle_seat: 25,
  // The water clips, not measured: the wade swings the arms like the walk, the strokes reach
  // forward and out like the reel, and the climb presses on the deck like the strains.
  wade: 18,
  swim_idle: 25,
  swim: 28,
  swim_fast: 28,
  climb_out: 28,
  // Magnet fishing in the world, not measured: the ready stance and the pay-out hold the hands
  // in front like the cast, and the lift pulls up and back like the reel.
  fish_ready: 18,
  fish_payout: 25,
  fish_lift: 32,
  // The jump, not measured: the arms swing back and up through the push and spread a little in
  // the air and on landing, like the run.
  jump: 18,
  fall: 18,
  land: 16,
};

/** The vest angle of a clip in radians, 0 without a vest. */
export function vestArmAngle(clip: PlayerClip, vest: boolean): number {
  return vest ? VEST_ARM_DEGREES[clip] * DEG_TO_RAD : 0;
}

// Scratch values: one player is posed at a time.
const AXIS = new Vec3();
const SHOULDER = new Vec3();
const ELBOW = new Vec3();
const OUTWARD = new Vec3();
const ROTATION = new Quat();
const PARENT = new Quat();
const ROOT = new Quat();
const TURN = new Quat();

/**
 * The rotation that turns an arm along `armDirection` by `angle` toward `outward`, about the
 * axis square to both: whether the arm hangs, reaches forward, or is raised, its elbow moves
 * away from the body's middle. An arm that already points straight out, or straight in, has no
 * such axis and is left alone (the identity).
 */
export function abductionRotation(
  armDirection: Vec3,
  outward: Vec3,
  angle: number,
  target: Quat = new Quat(),
): Quat {
  AXIS.cross(armDirection, outward);
  if (AXIS.lengthSq() < 1e-8 || angle === 0) return target.set(0, 0, 0, 1);
  AXIS.normalize();
  // In radians, as three's `setFromAxisAngle` (PlayCanvas's takes degrees).
  const half = angle / 2;
  const sine = Math.sin(half);
  return target.set(AXIS.x * sine, AXIS.y * sine, AXIS.z * sine, Math.cos(half));
}

/**
 * Turns a bone by a rotation given in world axes, about its own origin (the joint): the
 * rotation is taken into the frame of the bone's parent and applied before the bone's own.
 */
export function rotateInWorld(bone: GraphNode, worldRotation: Quat): void {
  const parent = bone.parent;
  if (parent === null) {
    bone.setLocalRotation(ROTATION.mul2(worldRotation, bone.getLocalRotation()));
    return;
  }
  PARENT.copy(parent.getRotation());
  // parent^-1 * R * parent, then the bone's own rotation.
  ROTATION.copy(PARENT).invert().mul(worldRotation).mul(PARENT);
  bone.setLocalRotation(ROTATION.mul(bone.getLocalRotation()));
}

/** The bones of one arm. */
export interface ArmBones {
  readonly upper: GraphNode;
  readonly lower: GraphNode;
}

/**
 * Turns both upper arms away from the torso by `angle` radians. `root` is the model's root: its
 * world rotation says where the player's sides are. Call it after the clip posed the skeleton;
 * PlayCanvas brings the world transforms up to date when they are read.
 */
export function poseArmsClear(
  root: GraphNode,
  arms: Readonly<Record<ArmSide, ArmBones>>,
  angle: number,
): void {
  if (angle === 0) return;
  ROOT.copy(root.getRotation());
  for (const side of ['left', 'right'] as const) {
    const { upper, lower } = arms[side];
    SHOULDER.copy(upper.getPosition());
    ELBOW.copy(lower.getPosition());
    const direction = ELBOW.sub(SHOULDER);
    OUTWARD.set(OUTWARD_X[side], 0, 0);
    ROOT.transformVector(OUTWARD, OUTWARD);
    rotateInWorld(upper, abductionRotation(direction, OUTWARD, angle, TURN));
  }
}
