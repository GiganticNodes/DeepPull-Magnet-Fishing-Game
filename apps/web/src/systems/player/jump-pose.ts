import { Quat, Vec3, type GraphNode } from 'playcanvas';

import { RAD_TO_DEG } from '../../engine/math/scalar.ts';
import { abductionRotation, rotateInWorld } from './arm-clearance.ts';
import { JumpMotion, type JumpFacts, type JumpPose } from './jump-motion.ts';

/**
 * Lays the jump's pose (`jump-motion.ts`) over the player model's skeleton after its clip (the
 * idle or the gait) posed it (presentation only). The hips drop and tip forward, the spine leans
 * and the neck turns back so the head keeps looking ahead, and each leg is solved by two bone
 * reaching so the ankle meets its target: where the clip put it (the feet stay planted while the
 * knees bend), held on the ground it pushed off from while the legs straighten, or drawn up under
 * the body in the air. The foot keeps the clip's turn and points its toes; while it pivots on the
 * ball the ankle rises with the heel, so the toes stay on the ground. The arms swing about the
 * shoulders, come out from the sides, and bend at the elbows.
 *
 * Signs, as in `run-lean.ts`: the model faces +Z with Y up and his left on +X.
 */

/** The bones the jump turns, by their glTF names (the Mixamo skeleton of the player model). */
export const JUMP_BONES = {
  hips: 'mixamorig:Hips',
  spine: ['mixamorig:Spine', 'mixamorig:Spine1', 'mixamorig:Spine2'],
  neck: 'mixamorig:Neck',
  legs: {
    left: [
      'mixamorig:LeftUpLeg',
      'mixamorig:LeftLeg',
      'mixamorig:LeftFoot',
      'mixamorig:LeftToeBase',
    ],
    right: [
      'mixamorig:RightUpLeg',
      'mixamorig:RightLeg',
      'mixamorig:RightFoot',
      'mixamorig:RightToeBase',
    ],
  },
  arms: {
    left: ['mixamorig:LeftArm', 'mixamorig:LeftForeArm'],
    right: ['mixamorig:RightArm', 'mixamorig:RightForeArm'],
  },
} as const;

/** The share of the trunk lean each spine bone takes, from the hips up. */
const SPINE_SHARES = [0.4, 0.3, 0.3] as const;
/** The neck turns back this share of the trunk's lean and tilt: the eyes stay on the way ahead. */
const NECK_COUNTER = 0.45;
/** A leg stretches to at most this share of its length (a locked knee is still a knee). */
export const LEG_STRETCH = 0.9995;
/** The heel to ball distance used when the model has no toe bone, meters. */
const DEFAULT_BALL = 0.12;

/** A bone the jump moves: its pose before the jump and the pose the jump left. */
interface TouchedBone {
  readonly bone: GraphNode;
  readonly basePosition: Vec3;
  readonly baseRotation: Quat;
  readonly writtenPosition: Vec3;
  readonly writtenRotation: Quat;
  live: boolean;
}

interface Leg {
  readonly thigh: GraphNode;
  readonly shin: GraphNode;
  readonly foot: GraphNode;
  readonly toe: GraphNode | undefined;
  /** The ankle's height on the ground it pushed off from (world y), measured in the wind-up. */
  pinY: number;
  /** The ankle as the clip put it, this frame (world). */
  readonly ankle: Vec3;
  /** The foot's world rotation as the clip put it, this frame. */
  readonly footRotation: Quat;
}

interface Arm {
  readonly upper: GraphNode;
  readonly fore: GraphNode;
  /** +1 for his left (+X), -1 for his right. */
  readonly outward: 1 | -1;
}

/** What the jump keeps per mounted model. */
interface JumpRig {
  readonly motion: JumpMotion;
  readonly touched: readonly TouchedBone[];
  readonly hips: GraphNode | undefined;
  readonly spine: readonly (GraphNode | undefined)[];
  readonly neck: GraphNode | undefined;
  readonly legs: readonly Leg[];
  readonly arms: readonly Arm[];
}

const RIGS = new WeakMap<GraphNode, JumpRig>();

function legOf(root: GraphNode, names: readonly string[]): Leg | undefined {
  const [thigh, shin, foot, toe] = names.map((name) => root.findByName(name) ?? undefined);
  if (thigh === undefined || shin === undefined || foot === undefined) return undefined;
  return { thigh, shin, foot, toe, pinY: Number.NaN, ankle: new Vec3(), footRotation: new Quat() };
}

function armOf(root: GraphNode, names: readonly string[], outward: 1 | -1): Arm | undefined {
  const [upper, fore] = names.map((name) => root.findByName(name) ?? undefined);
  if (upper === undefined || fore === undefined) return undefined;
  return { upper, fore, outward };
}

/** The jump rig of a model root, made the first time it is asked for. */
function rigOf(root: GraphNode): JumpRig {
  let rig = RIGS.get(root);
  if (rig === undefined) {
    const find = (name: string) => root.findByName(name) ?? undefined;
    const legs = [legOf(root, JUMP_BONES.legs.left), legOf(root, JUMP_BONES.legs.right)].filter(
      (leg): leg is Leg => leg !== undefined,
    );
    const arms = [
      armOf(root, JUMP_BONES.arms.left, 1),
      armOf(root, JUMP_BONES.arms.right, -1),
    ].filter((arm): arm is Arm => arm !== undefined);
    const hips = find(JUMP_BONES.hips);
    const spine = JUMP_BONES.spine.map(find);
    const neck = find(JUMP_BONES.neck);
    const bones: GraphNode[] = [];
    for (const bone of [hips, ...spine, neck]) if (bone !== undefined) bones.push(bone);
    for (const leg of legs) bones.push(leg.thigh, leg.shin, leg.foot);
    for (const arm of arms) bones.push(arm.upper, arm.fore);
    rig = {
      motion: new JumpMotion(),
      touched: bones.map((bone) => ({
        bone,
        basePosition: new Vec3(),
        baseRotation: new Quat(),
        writtenPosition: new Vec3(),
        writtenRotation: new Quat(),
        live: false,
      })),
      hips,
      spine,
      neck,
      legs,
      arms,
    };
    RIGS.set(root, rig);
  }
  return rig;
}

/**
 * Steps the jump motion of the player model under `root` by one drawn frame and returns its pose,
 * before the clips are chosen and posed: `gaitBase` says which clip the jump keeps and `holdGait`
 * holds the gait's stride in the air. `applyJumpPose` lays the pose over the clip afterwards.
 */
export function stepJumpMotion(root: GraphNode, facts: JumpFacts, delta: number): JumpPose {
  return rigOf(root).motion.update(facts, delta);
}

/** Forgets the jump of the model under `root` (it stood up elsewhere, or got into a vehicle). */
export function resetJumpMotion(root: GraphNode): void {
  rigOf(root).motion.reset();
}

/** True for two rotations equal to rounding. */
function sameRotation(a: Quat, b: Quat): boolean {
  return (
    Math.abs(a.x - b.x) < 1e-6 &&
    Math.abs(a.y - b.y) < 1e-6 &&
    Math.abs(a.z - b.z) < 1e-6 &&
    Math.abs(a.w - b.w) < 1e-6
  );
}

function samePosition(a: Vec3, b: Vec3): boolean {
  return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.z - b.z) < 1e-6;
}

// Scratch values: one figure is posed at a time.
const SIDE = new Vec3();
const UP = new Vec3();
const FORWARD = new Vec3();
const POINT = new Vec3();
const TARGET = new Vec3();
const HIP = new Vec3();
const KNEE = new Vec3();
const ANKLE = new Vec3();
const TO_TARGET = new Vec3();
const BEND = new Vec3();
const SOLVED_KNEE = new Vec3();
const SOLVED_ANKLE = new Vec3();
const FROM = new Vec3();
const TO = new Vec3();
const ARM = new Vec3();
const OUTWARD = new Vec3();
const TURN = new Quat();
const TURNED = new Quat();

/**
 * Lays the jump's pose over the skeleton of the player model under `root`, after its clip (and
 * the vest's arm turn and the run's lean) posed it. With `pose.active` false it only takes back
 * what the last frame wrote to a bone the clip left alone.
 */
export function applyJumpPose(root: GraphNode, pose: Readonly<JumpPose>): void {
  const rig = rigOf(root);
  // A bone the clip left alone still holds last frame's jump: back to its pose before it.
  for (const touched of rig.touched) {
    if (
      touched.live &&
      sameRotation(touched.bone.getLocalRotation(), touched.writtenRotation) &&
      samePosition(touched.bone.getLocalPosition(), touched.writtenPosition)
    ) {
      touched.bone.setLocalPosition(touched.basePosition);
      touched.bone.setLocalRotation(touched.baseRotation);
    }
    touched.live = false;
  }
  if (!pose.active) {
    for (const leg of rig.legs) leg.pinY = Number.NaN;
    return;
  }
  for (const touched of rig.touched) {
    touched.basePosition.copy(touched.bone.getLocalPosition());
    touched.baseRotation.copy(touched.bone.getLocalRotation());
  }
  posed(rig, root, pose);
  for (const touched of rig.touched) {
    touched.writtenPosition.copy(touched.bone.getLocalPosition());
    touched.writtenRotation.copy(touched.bone.getLocalRotation());
    touched.live = true;
  }
}

/** Turns `bone` about a world `axis` by `angle` radians, about its own joint. */
function turn(bone: GraphNode, axis: Vec3, angle: number): void {
  if (angle === 0 || !Number.isFinite(angle)) return;
  TURN.setFromAxisAngle(axis, angle * RAD_TO_DEG);
  rotateInWorld(bone, TURN);
}

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function posed(rig: JumpRig, root: GraphNode, pose: Readonly<JumpPose>): void {
  const world = root.getWorldTransform();
  world.getX(SIDE).normalize();
  world.getY(UP).normalize();
  world.getZ(FORWARD).normalize();

  // Where the clip put the feet, before anything moves.
  for (const leg of rig.legs) {
    leg.ankle.copy(leg.foot.getPosition());
    leg.footRotation.copy(leg.foot.getRotation());
    if (pose.measure || !Number.isFinite(leg.pinY)) leg.pinY = leg.ankle.y;
  }

  // The hips drop and tip forward; the legs hang from them and are solved below.
  const crouch = finite(pose.crouch);
  const tilt = finite(pose.tilt);
  if (rig.hips !== undefined) {
    if (crouch !== 0) {
      POINT.copy(rig.hips.getPosition()).sub(TARGET.copy(UP).mulScalar(crouch));
      rig.hips.setPosition(POINT);
    }
    turn(rig.hips, SIDE, tilt);
  }
  // The trunk leans over the spine; the neck turns back part of it.
  const lean = finite(pose.lean);
  for (let index = 0; index < rig.spine.length; index += 1) {
    const bone = rig.spine[index];
    if (bone !== undefined) turn(bone, SIDE, lean * (SPINE_SHARES[index] ?? 0));
  }
  if (rig.neck !== undefined) turn(rig.neck, SIDE, -(lean + tilt) * NECK_COUNTER);

  const lift = Math.max(0, finite(pose.lift));
  const pin = Math.min(1, Math.max(0, finite(pose.pin)));
  const pivot = Math.min(1, Math.max(0, finite(pose.pivot)));
  const toe = finite(pose.toe);
  for (const leg of rig.legs) {
    // On the ball, the heel and the ankle rise as the toes point.
    const ball = ballLength(leg);
    const heel = pivot * ball * Math.max(0, Math.sin(toe));
    TARGET.copy(leg.ankle).add(POINT.copy(UP).mulScalar(lift + heel));
    if (pin > 0 && Number.isFinite(leg.pinY)) {
      const held = Math.min(TARGET.y, leg.pinY + heel);
      TARGET.y += (held - TARGET.y) * pin;
    }
    reachLeg(leg, TARGET, FORWARD);
    // The foot keeps the clip's turn, the toes pointed by `toe`.
    leg.foot.setRotation(leg.footRotation);
    turn(leg.foot, SIDE, toe);
  }

  const swing = finite(pose.swing);
  const spread = finite(pose.spread);
  const elbow = finite(pose.elbow);
  for (const arm of rig.arms) {
    if (spread !== 0) {
      ARM.copy(arm.fore.getPosition()).sub(arm.upper.getPosition());
      OUTWARD.copy(SIDE).mulScalar(arm.outward);
      rotateInWorld(arm.upper, abductionRotation(ARM, OUTWARD, spread, TURN));
    }
    // About his left (+X) a negative angle takes a hanging arm forward.
    turn(arm.upper, SIDE, -swing);
    turn(arm.fore, SIDE, -elbow);
  }
}

/** The heel to ball distance of a foot along the ground, meters. */
function ballLength(leg: Leg): number {
  if (leg.toe === undefined) return DEFAULT_BALL;
  POINT.copy(leg.toe.getPosition()).sub(leg.foot.getPosition());
  const along = Math.hypot(POINT.x, POINT.z);
  return along > 0.03 && along < 0.3 ? along : DEFAULT_BALL;
}

/**
 * Two bone reaching for a leg: the thigh and the shin turn so the ankle meets `target` (world),
 * each keeping its length; the knee bends toward where it bent already, else toward `forward`.
 * A target out of reach is met as far as the leg stretches toward it.
 */
export function reachLeg(
  leg: Pick<Leg, 'thigh' | 'shin' | 'foot'>,
  target: Vec3,
  forward: Vec3,
): void {
  HIP.copy(leg.thigh.getPosition());
  KNEE.copy(leg.shin.getPosition());
  ANKLE.copy(leg.foot.getPosition());
  const upper = FROM.sub2(KNEE, HIP).length();
  const lower = TO.sub2(ANKLE, KNEE).length();
  TO_TARGET.sub2(target, HIP);
  const distance = TO_TARGET.length();
  if (upper < 1e-5 || lower < 1e-5 || distance < 1e-5 || !Number.isFinite(distance)) return;
  TO_TARGET.mulScalar(1 / distance);
  const reach = Math.min(
    Math.max(distance, Math.abs(upper - lower) + 1e-4),
    (upper + lower) * LEG_STRETCH,
  );
  // The bend: the knee's way off the line to the target now (never backward: a tipped pelvis
  // swings a straight leg's knee behind the line), with a nudge forward so a straight leg bends
  // its knee the right way.
  BEND.sub2(KNEE, HIP);
  BEND.sub(POINT.copy(TO_TARGET).mulScalar(BEND.dot(TO_TARGET)));
  const backward = BEND.dot(forward);
  if (backward < 0) BEND.sub(POINT.copy(forward).mulScalar(backward));
  BEND.add(POINT.copy(forward).mulScalar(0.05 * upper));
  BEND.sub(POINT.copy(TO_TARGET).mulScalar(BEND.dot(TO_TARGET)));
  if (BEND.lengthSq() < 1e-10) {
    BEND.copy(forward).sub(POINT.copy(TO_TARGET).mulScalar(forward.dot(TO_TARGET)));
    if (BEND.lengthSq() < 1e-10) return;
  }
  BEND.normalize();
  const cosine = Math.min(
    1,
    Math.max(-1, (upper * upper + reach * reach - lower * lower) / (2 * upper * reach)),
  );
  const along = upper * cosine;
  const out = Math.sqrt(Math.max(0, upper * upper - along * along));
  SOLVED_KNEE.copy(HIP).add(POINT.copy(TO_TARGET).mulScalar(along)).add(BEND.mulScalar(out));
  SOLVED_ANKLE.copy(HIP).add(POINT.copy(TO_TARGET).mulScalar(reach));
  // The thigh onto the solved knee, then the shin onto the solved ankle.
  aim(leg.thigh, FROM.sub2(KNEE, HIP), TO.sub2(SOLVED_KNEE, HIP));
  KNEE.copy(leg.shin.getPosition());
  aim(leg.shin, FROM.sub2(leg.foot.getPosition(), KNEE), TO.sub2(SOLVED_ANKLE, KNEE));
}

/** Turns `bone` by the shortest arc that takes the world direction `from` onto `to`. */
function aim(bone: GraphNode, from: Vec3, to: Vec3): void {
  if (from.lengthSq() < 1e-12 || to.lengthSq() < 1e-12) return;
  from.normalize();
  to.normalize();
  if (from.dot(to) > 1 - 1e-12) return;
  TURN.setFromDirections(from, to);
  bone.setRotation(TURNED.mul2(TURN, bone.getRotation()));
}
