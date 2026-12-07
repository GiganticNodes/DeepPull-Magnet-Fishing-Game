import { Quat, Vec3, type GraphNode } from 'playcanvas';

import { RAD_TO_DEG } from '../../engine/math/scalar.ts';
import { abductionRotation, rotateInWorld } from '../player/arm-clearance.ts';
import { toolMotion } from '../player/player-clips.ts';
import { fishingLive, useFishingStore } from './fishing-store.ts';
import { castStage } from './rig-stage.ts';
import { FOLLOW_SECONDS, ThrowSwing, type SwingFacts, type SwingPose } from './throw-motion.ts';

/**
 * The angler's throw on the figure (presentation only): the wind-up swings of the right arm while
 * the throw button is held, the last swing back and the swing forward to the release, and the
 * follow-through, laid over the fishing clips after they posed the skeleton (`fish_ready` with
 * the magnet in hand, `fish_payout` once it flies). The elbow straightens for the swing, the arm
 * is held a little out from the side so the magnet clears the leg, the chest turns away on the
 * back swing and into the throw, the trunk rocks back and forward, and the neck turns back the
 * other way so the head keeps looking at the water. The machine magnets of the crane are swung
 * out by the boom, so the crane's clip plays alone. Nothing here reads or decides an outcome: the
 * swing follows the throw button and the timeline of the cast (`castStage`), which depends only
 * on the distance of the throw.
 */

/** The bones the swing turns, by their glTF names (the Mixamo skeleton of the player model). */
export const THROW_BONES = {
  spine: ['mixamorig:Spine', 'mixamorig:Spine1', 'mixamorig:Spine2'],
  neck: 'mixamorig:Neck',
  upper: 'mixamorig:RightArm',
  fore: 'mixamorig:RightForeArm',
  hand: 'mixamorig:RightHand',
} as const;

/** The share of the chest's turn and lean each spine bone takes, from the hips up. */
const SPINE_SHARES = [0.3, 0.35, 0.35] as const;
/** The neck turns back this share of the chest's turn, and tips back this share of its lean. */
const NECK_TWIST = 0.6;
const NECK_LEAN = 0.5;
/**
 * The elbow keeps at least this bend (radians) however far the swing straightens it: a thrower's
 * arm stays soft, and a locked elbow reads as a broken one from behind.
 */
export const ELBOW_SOFT = (14 * Math.PI) / 180;

/**
 * A bone the swing turns, with its pose before the swing and the pose the swing left: a clip
 * that does not key the bone leaves the swing's pose in place, and it is taken back next frame
 * instead of turning further and further.
 */
interface TurnedBone {
  readonly bone: GraphNode;
  readonly base: Quat;
  readonly written: Quat;
  live: boolean;
}

/** What the swing keeps per mounted model. */
interface ThrowRig {
  readonly swing: ThrowSwing;
  readonly turned: readonly TurnedBone[];
  readonly spine: readonly (GraphNode | undefined)[];
  readonly neck: GraphNode | undefined;
  readonly upper: GraphNode | undefined;
  readonly fore: GraphNode | undefined;
  readonly hand: GraphNode | undefined;
  /** When it was last posed, milliseconds (`performance.now`). */
  posedAt: number;
}

const RIGS = new WeakMap<GraphNode, ThrowRig>();

function rigOf(root: GraphNode): ThrowRig {
  let rig = RIGS.get(root);
  if (rig === undefined) {
    const find = (name: string) => root.findByName(name) ?? undefined;
    const spine = THROW_BONES.spine.map(find);
    const neck = find(THROW_BONES.neck);
    const upper = find(THROW_BONES.upper);
    const fore = find(THROW_BONES.fore);
    const turned: TurnedBone[] = [];
    for (const bone of [...spine, neck, upper, fore]) {
      if (bone !== undefined)
        turned.push({ bone, base: new Quat(), written: new Quat(), live: false });
    }
    rig = {
      swing: new ThrowSwing(),
      turned,
      spine,
      neck,
      upper,
      fore,
      hand: find(THROW_BONES.hand),
      posedAt: Number.NEGATIVE_INFINITY,
    };
    RIGS.set(root, rig);
  }
  return rig;
}

const NONE: SwingFacts = { kind: 'none' };

type Writable<T> = { -readonly [K in keyof T]: T[K] };
/** The facts handed out, written in place each frame (`ThrowSwing.update` never keeps them). */
const THROW_FACTS: Writable<Extract<SwingFacts, { kind: 'throw' }>> = {
  kind: 'throw',
  id: 0,
  seconds: 0,
  distance: 0,
};
const FOLLOW_FACTS: Writable<Extract<SwingFacts, { kind: 'follow' }>> = {
  kind: 'follow',
  id: 0,
  seconds: 0,
  distance: 0,
};
const WIND_UP_FACTS: Writable<Extract<SwingFacts, { kind: 'windUp' }>> = {
  kind: 'windUp',
  held: 0,
  power: 0,
};

function moving(
  out: Writable<Extract<SwingFacts, { kind: 'throw' | 'follow' }>>,
  id: number,
  seconds: number,
  distance: number,
): SwingFacts {
  out.id = id;
  out.seconds = seconds;
  out.distance = distance;
  return out;
}

/**
 * What the angler does with the magnet at `nowMs` (`performance.now()`), from the fishing store:
 * winding up while the throw button is held, throwing from the moment it is let go (the throw
 * request, then the cast's `throw` stage), following through as the magnet flies. The object
 * returned is reused by the next call.
 */
export function swingFacts(nowMs: number): SwingFacts {
  const state = useFishingStore.getState();
  if (state.lakeId === undefined) return NONE;
  const cast = state.cast?.lakeId === state.lakeId ? state.cast : undefined;
  if (cast !== undefined) {
    if (toolMotion(cast.tool) === 'crane') return NONE;
    const { stage, seconds } = castStage(cast, nowMs);
    if (stage === 'throw') return moving(THROW_FACTS, cast.startedAt, seconds, cast.distance);
    if (stage === 'flight' && seconds < FOLLOW_SECONDS) {
      return moving(FOLLOW_FACTS, cast.startedAt, seconds, cast.distance);
    }
  }
  const tool = state.gear?.tool ?? state.tool;
  if (tool !== undefined && toolMotion(tool) === 'crane') return NONE;
  // Let go, not yet taken up as a cast: the throw has begun all the same.
  const request = state.throwRequest;
  if (request !== undefined) {
    const seconds = Math.max(0, (nowMs - request.at) / 1_000);
    return moving(THROW_FACTS, request.at, seconds, request.aim.distance);
  }
  if (fishingLive.charging && (cast === undefined || castStage(cast, nowMs).stage === 'rest')) {
    WIND_UP_FACTS.held = fishingLive.held;
    WIND_UP_FACTS.power = fishingLive.power;
    return WIND_UP_FACTS;
  }
  return NONE;
}

// Scratch values: one figure is posed at a time.
const UP = new Vec3(0, 1, 0);
const SIDE = new Vec3();
const RIGHT = new Vec3();
const SHOULDER = new Vec3();
const ELBOW = new Vec3();
const WRIST = new Vec3();
const UPPER = new Vec3();
const LOWER = new Vec3();
const AXIS = new Vec3();
const TURN = new Quat();
const TIP = new Quat();
const BEND = new Quat();
const OUT = new Quat();
const SWING = new Quat();

/** A frame longer than this (seconds) since the last pose starts the swing afresh. */
const GAP_SECONDS = 0.5;

/**
 * Advances and poses the throw on the player model under `root` for one frame, after its clip
 * (and the vest's arm turn) posed the skeleton. `reducedMotion` keeps the wind-up from swinging.
 */
export function poseThrow(root: GraphNode, nowMs: number, reducedMotion: boolean): void {
  const rig = rigOf(root);
  const gap = (nowMs - rig.posedAt) / 1_000;
  rig.posedAt = nowMs;
  const delta = gap > 0 && gap < GAP_SECONDS ? gap : 0;
  const pose = rig.swing.update(swingFacts(nowMs), delta, reducedMotion);
  // A bone the clip left alone still holds last frame's swing: back to its pose before it.
  for (const turned of rig.turned) {
    if (turned.live && sameRotation(turned.bone.getLocalRotation(), turned.written)) {
      turned.bone.setLocalRotation(turned.base);
    }
    turned.live = false;
  }
  if (pose.weight <= 1e-4 && pose.elbow <= 1e-4 && pose.abduct <= 1e-4) return;
  for (const turned of rig.turned) turned.base.copy(turned.bone.getLocalRotation());
  applySwing(rig, root, pose);
  for (const turned of rig.turned) {
    turned.written.copy(turned.bone.getLocalRotation());
    turned.live = true;
  }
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

/** Turns the bones of `rig` by the swing `pose` (see the module comment). */
function applySwing(rig: ThrowRig, root: GraphNode, pose: SwingPose): void {
  const weight = pose.weight;
  // The body's left (+X of the model) and right sides in the world.
  root.getWorldTransform().getX(SIDE).normalize();
  RIGHT.copy(SIDE).mulScalar(-1);

  // The chest turns and the trunk rocks, spread over the spine; the neck turns back.
  const twist = pose.twist * weight;
  const lean = pose.lean * weight;
  for (let index = 0; index < rig.spine.length; index += 1) {
    const bone = rig.spine[index];
    if (bone === undefined) continue;
    const share = SPINE_SHARES[index] ?? 0;
    TURN.setFromAxisAngle(UP, twist * share * RAD_TO_DEG);
    rotateInWorld(bone, TURN);
    // About +X: a positive angle moves the top forward.
    TIP.setFromAxisAngle(SIDE, lean * share * RAD_TO_DEG);
    rotateInWorld(bone, TIP);
  }
  if (rig.neck !== undefined) {
    TURN.setFromAxisAngle(UP, -twist * NECK_TWIST * RAD_TO_DEG);
    rotateInWorld(rig.neck, TURN);
    TIP.setFromAxisAngle(SIDE, -lean * NECK_LEAN * RAD_TO_DEG);
    rotateInWorld(rig.neck, TIP);
  }

  const { upper, fore, hand } = rig;
  if (upper === undefined || fore === undefined || hand === undefined) return;
  // The elbow straightens toward the upper arm's line, about its own hinge.
  SHOULDER.copy(upper.getPosition());
  ELBOW.copy(fore.getPosition());
  WRIST.copy(hand.getPosition());
  UPPER.sub2(ELBOW, SHOULDER);
  LOWER.sub2(WRIST, ELBOW);
  const lengths = UPPER.length() * LOWER.length();
  if (lengths > 1e-8 && pose.elbow > 0) {
    const bend = Math.acos(Math.min(1, Math.max(-1, UPPER.dot(LOWER) / lengths)));
    const straighten = Math.min(pose.elbow, bend - ELBOW_SOFT);
    AXIS.cross(LOWER, UPPER);
    if (straighten > 0 && AXIS.lengthSq() > 1e-10) {
      AXIS.normalize();
      BEND.setFromAxisAngle(AXIS, straighten * RAD_TO_DEG);
      rotateInWorld(fore, BEND);
    }
  }
  // Out from the side a little, so the swinging magnet clears the leg.
  if (pose.abduct > 0) {
    UPPER.sub2(fore.getPosition(), upper.getPosition());
    rotateInWorld(upper, abductionRotation(UPPER, RIGHT, pose.abduct, OUT));
  }
  // The swing itself: about the chest's right side (turned with the chest), > 0 forward.
  const arm = pose.arm * weight;
  if (arm !== 0) {
    TURN.setFromAxisAngle(UP, twist * RAD_TO_DEG);
    TURN.transformVector(RIGHT, AXIS);
    SWING.setFromAxisAngle(AXIS, arm * RAD_TO_DEG);
    rotateInWorld(upper, SWING);
  }
}
