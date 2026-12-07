import { Quat, Vec3, type GraphNode } from 'playcanvas';

import { RAD_TO_DEG } from '../../engine/math/scalar.ts';
import { rotateInWorld } from '../player/arm-clearance.ts';
import { toolMotion } from '../player/player-clips.ts';
import type { Point3 } from './line-path.ts';
import { useFishingStore } from './fishing-store.ts';
import { SLACK_SECONDS, castStage, type RigStage } from './rig-stage.ts';
import { HOLD_POLE, WRIST_MAX, holdWeight, holdWrist, leanBack, solveArm } from './rope-hold.ts';

/**
 * The angler's arms on the rope while fishing (presentation only), laid over the clip after it
 * posed the skeleton and before the throw's swing (`throw-pose.ts`): the right arm's hold of the
 * rope while the magnet flies and sinks (a two-bone solve, `rope-hold.ts`), the lean back while
 * the angler pulls hand over hand, and both wrists kept within a natural bend. It follows the
 * cast's stage (`castStage`) and never reads or decides an outcome.
 */

/** The bones it turns, by their glTF names (the Mixamo skeleton of the player model). */
export const HOLD_BONES = {
  spine: ['mixamorig:Spine', 'mixamorig:Spine1', 'mixamorig:Spine2'],
  right: {
    upper: 'mixamorig:RightArm',
    fore: 'mixamorig:RightForeArm',
    hand: 'mixamorig:RightHand',
    knuckle: 'mixamorig:RightHandMiddle1',
  },
  left: {
    upper: 'mixamorig:LeftArm',
    fore: 'mixamorig:LeftForeArm',
    hand: 'mixamorig:LeftHand',
    knuckle: 'mixamorig:LeftHandMiddle1',
  },
} as const;

/** The share of the lean each spine bone takes, from the hips up. */
const SPINE_SHARES = [0.3, 0.35, 0.35] as const;

interface ArmRig {
  readonly upper: GraphNode;
  readonly fore: GraphNode;
  readonly hand: GraphNode;
  readonly knuckle: GraphNode;
}

interface HoldRig {
  readonly spine: readonly (GraphNode | undefined)[];
  readonly right: ArmRig | undefined;
  readonly left: ArmRig | undefined;
}

const RIGS = new WeakMap<GraphNode, HoldRig>();

function armOf(root: GraphNode, names: (typeof HOLD_BONES)['right' | 'left']): ArmRig | undefined {
  const upper = root.findByName(names.upper);
  const fore = root.findByName(names.fore);
  const hand = root.findByName(names.hand);
  const knuckle = root.findByName(names.knuckle);
  if (upper === null || fore === null || hand === null || knuckle === null) return undefined;
  return { upper, fore, hand, knuckle };
}

function rigOf(root: GraphNode): HoldRig {
  let rig = RIGS.get(root);
  if (rig === undefined) {
    rig = {
      spine: HOLD_BONES.spine.map((name) => root.findByName(name) ?? undefined),
      right: armOf(root, HOLD_BONES.right),
      left: armOf(root, HOLD_BONES.left),
    };
    RIGS.set(root, rig);
  }
  return rig;
}

/** What the hold does this frame. */
interface HoldFacts {
  /** False while the player does not fish: nothing is touched. */
  fishing: boolean;
  /** The crane's levers: its own clip works the arms. */
  crane: boolean;
  stage: RigStage | 'rest';
  seconds: number;
}

const FACTS: HoldFacts = { fishing: false, crane: false, stage: 'rest', seconds: 0 };

/** The hold's facts at `nowMs` (`performance.now()`), from the fishing store. Reused per call. */
export function holdFacts(nowMs: number): HoldFacts {
  const state = useFishingStore.getState();
  FACTS.fishing = state.lakeId !== undefined;
  FACTS.stage = 'rest';
  FACTS.seconds = 0;
  FACTS.crane = false;
  if (!FACTS.fishing) return FACTS;
  const cast = state.cast?.lakeId === state.lakeId ? state.cast : undefined;
  const tool = cast?.tool ?? state.gear?.tool ?? state.tool;
  FACTS.crane = tool !== undefined && toolMotion(tool) === 'crane';
  if (cast !== undefined) {
    const now = castStage(cast, nowMs);
    FACTS.stage = now.stage;
    FACTS.seconds = now.seconds;
  }
  return FACTS;
}

// Scratch values: one figure is posed at a time.
const SIDE = new Vec3();
const UP = new Vec3();
const FORWARD = new Vec3();
const A = new Vec3();
const B = new Vec3();
const AXIS = new Vec3();
const TURN = new Quat();
const SHOULDER: Point3 = { x: 0, y: 0, z: 0 };
const TARGET: Point3 = { x: 0, y: 0, z: 0 };
const POLE: Point3 = { x: 0, y: 0, z: 0 };
const ELBOW: Point3 = { x: 0, y: 0, z: 0 };
const WRIST: Point3 = { x: 0, y: 0, z: 0 };
const LOCAL: Point3 = { x: 0, y: 0, z: 0 };

/** Writes the body-frame direction `v` (+x left, +y up, +z forward) in the world into `out`. */
function toWorld(out: Point3, v: Readonly<Point3>): Point3 {
  out.x = SIDE.x * v.x + UP.x * v.y + FORWARD.x * v.z;
  out.y = SIDE.y * v.x + UP.y * v.y + FORWARD.y * v.z;
  out.z = SIDE.z * v.x + UP.z * v.y + FORWARD.z * v.z;
  return out;
}

/**
 * Turns `bone` about its joint at `joint` by `weight` of the shortest turn that points its child
 * from `from` to `to` (world points).
 */
function aimBone(
  bone: GraphNode,
  joint: Readonly<Vec3>,
  from: Readonly<Vec3>,
  to: Readonly<Point3>,
  weight: number,
): void {
  A.sub2(from, joint);
  B.set(to.x - joint.x, to.y - joint.y, to.z - joint.z);
  turnBetween(bone, A, B, weight, 0);
}

/**
 * Turns `bone` in the world by `weight` of the shortest turn from direction `a` to `b`, less
 * `keep` radians of it (the turn stops that short of `b`). `a` and `b` are overwritten.
 */
function turnBetween(bone: GraphNode, a: Vec3, b: Vec3, weight: number, keep: number): void {
  if (a.lengthSq() < 1e-12 || b.lengthSq() < 1e-12) return;
  a.normalize();
  b.normalize();
  const angle = Math.acos(Math.min(1, Math.max(-1, a.dot(b))));
  const turn = (angle - keep) * weight;
  if (turn <= 1e-5) return;
  AXIS.cross(a, b);
  if (AXIS.lengthSq() < 1e-12) return;
  AXIS.normalize();
  TURN.setFromAxisAngle(AXIS, turn * RAD_TO_DEG);
  rotateInWorld(bone, TURN);
}

/** Bends the hand of `arm` back toward its forearm's line so it stays within `WRIST_MAX`. */
function keepWrist(arm: ArmRig): void {
  const elbow = arm.fore.getPosition();
  const wrist = arm.hand.getPosition();
  A.sub2(wrist, elbow);
  B.sub2(arm.knuckle.getPosition(), wrist);
  // Turning the hand from its own line back toward the forearm's, all but the limit.
  const fore = AXIS.copy(A);
  A.copy(B);
  B.copy(fore);
  turnBetween(arm.hand, A, B, 1, WRIST_MAX);
}

/**
 * Poses the hold on the player model under `root` for one frame, after its clip posed the
 * skeleton. `nowMs` is `performance.now()`; `still` (reduced motion) keeps the hold from swaying
 * and the lean from rocking. Touches nothing while the player does not fish.
 */
export function poseRopeHold(root: GraphNode, nowMs: number, still = false): void {
  const facts = holdFacts(nowMs);
  if (!facts.fishing) return;
  const rig = rigOf(root);
  const transform = root.getWorldTransform();
  transform.getX(SIDE).normalize();
  transform.getY(UP).normalize();
  transform.getZ(FORWARD).normalize();

  // The trunk leans back while the hands pull the line in, rocking on one clock through the
  // stages; the empty line's lean is gone by the time it is in.
  const left = facts.stage === 'slack' ? SLACK_SECONDS - facts.seconds : Number.POSITIVE_INFINITY;
  const lean = facts.crane ? 0 : leanBack(facts.stage, facts.seconds, still, nowMs / 1_000, left);
  if (lean > 1e-5) {
    for (let index = 0; index < rig.spine.length; index += 1) {
      const bone = rig.spine[index];
      if (bone === undefined) continue;
      // About +X (the body's left): a positive angle tips the top forward.
      TURN.setFromAxisAngle(SIDE, -lean * (SPINE_SHARES[index] ?? 0) * RAD_TO_DEG);
      rotateInWorld(bone, TURN);
    }
  }

  // The right fist holds the rope at the waist while the magnet flies and sinks.
  const right = rig.right;
  const weight = facts.crane ? 0 : holdWeight(facts.stage, facts.seconds);
  if (right !== undefined && weight > 1e-4) {
    const shoulder = right.upper.getPosition();
    SHOULDER.x = shoulder.x;
    SHOULDER.y = shoulder.y;
    SHOULDER.z = shoulder.z;
    const upper = shoulder.distance(right.fore.getPosition());
    const lower = right.fore.getPosition().distance(right.hand.getPosition());
    toWorld(TARGET, holdWrist(LOCAL, nowMs / 1_000, still));
    const span = upper + lower;
    TARGET.x = SHOULDER.x + TARGET.x * span;
    TARGET.y = SHOULDER.y + TARGET.y * span;
    TARGET.z = SHOULDER.z + TARGET.z * span;
    toWorld(POLE, HOLD_POLE);
    solveArm(ELBOW, WRIST, SHOULDER, TARGET, POLE, upper, lower);
    aimBone(right.upper, right.upper.getPosition(), right.fore.getPosition(), ELBOW, weight);
    aimBone(right.fore, right.fore.getPosition(), right.hand.getPosition(), WRIST, weight);
  }

  // Both wrists within a natural bend, whatever the clip and the hold did.
  if (right !== undefined) keepWrist(right);
  if (rig.left !== undefined) keepWrist(rig.left);
}
