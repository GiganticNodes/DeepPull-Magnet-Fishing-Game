import { Quat, Vec3, type GraphNode } from 'playcanvas';

/**
 * A pose of one character's rig put on another's, and arms reaching for a point (presentation
 * only). Every character of the game shares the Mixamo rig (`mixamorig:*`, 52 bones, each bone
 * along its local +Y), with the bind poses within a few degrees of each other, so a pose moves
 * across rigs by giving each bone the world rotation it has in the source: the bones keep their
 * own lengths and the directions follow. Two bone reaching then puts the hands where a seat
 * wants them (the rim of a steering wheel, a lap), whatever the arm's length.
 */

/** The prefix of every bone of the shared rig. */
export const BONE_PREFIX = 'mixamorig:';

export interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

// Scratch of the functions below: they run one at a time.
const ROOT_INVERSE = new Quat();
const ROOT_ROTATION = new Quat();
const TURN = new Quat();
const TURNED = new Quat();
const FROM = new Vec3();
const TO = new Vec3();

/** The rotation of every bone of the rig under `root`, in `root`'s frame, by bone name. */
export function boneRotations(root: GraphNode): Map<string, Quat> {
  ROOT_INVERSE.copy(root.getRotation()).invert();
  const rotations = new Map<string, Quat>();
  root.forEach((node) => {
    if (!node.name.startsWith(BONE_PREFIX)) return;
    rotations.set(node.name, new Quat().mul2(ROOT_INVERSE, node.getRotation()));
  });
  return rotations;
}

/**
 * Gives every bone under `root` that `rotations` names that rotation in `root`'s frame, parents
 * first (the walk is depth first), so each child's own rotation is set against its posed parent.
 * Bone positions are not touched: each rig keeps its own proportions.
 */
export function applyBoneRotations(root: GraphNode, rotations: ReadonlyMap<string, Quat>): void {
  ROOT_ROTATION.copy(root.getRotation());
  root.forEach((node) => {
    const rotation = rotations.get(node.name);
    if (rotation === undefined) return;
    node.setRotation(TURNED.mul2(ROOT_ROTATION, rotation));
  });
}

function sub(a: Point, b: Point): Point {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function dot(a: Point, b: Point): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function length(a: Point): number {
  return Math.hypot(a.x, a.y, a.z);
}

function along(origin: Point, direction: Point, distance: number): Point {
  return {
    x: origin.x + direction.x * distance,
    y: origin.y + direction.y * distance,
    z: origin.z + direction.z * distance,
  };
}

/** The share of an arm's full length it may stretch to: a locked straight elbow looks wrong. */
export const MAX_STRETCH = 0.98;

/**
 * Two bone reaching: where the elbow and the wrist go for the wrist to reach `target` from
 * `shoulder`, the upper arm and the forearm keeping their lengths (from `elbow` and `wrist`).
 * The elbow bends toward `pole` (a direction; by default the side the elbow already bent to),
 * and a target out of reach is met as far as the arm stretches toward it.
 */
export function twoBoneReach(
  shoulder: Point,
  elbow: Point,
  wrist: Point,
  target: Point,
  pole?: Point,
): { readonly elbow: Point; readonly wrist: Point } {
  const upper = length(sub(elbow, shoulder));
  const lower = length(sub(wrist, elbow));
  const toTarget = sub(target, shoulder);
  const distanceToTarget = length(toTarget);
  if (distanceToTarget < 1e-6 || upper < 1e-6 || lower < 1e-6) return { elbow, wrist };
  const direction = {
    x: toTarget.x / distanceToTarget,
    y: toTarget.y / distanceToTarget,
    z: toTarget.z / distanceToTarget,
  };
  const reach = Math.min(
    Math.max(distanceToTarget, Math.abs(upper - lower) + 1e-4),
    (upper + lower) * MAX_STRETCH,
  );
  // The bend: the pole (or the current elbow) off the line to the target, else straight down.
  const hint = pole ?? sub(elbow, shoulder);
  let bend = along(hint, direction, -dot(hint, direction));
  if (length(bend) < 1e-5) {
    const down = { x: 0, y: -1, z: 0 };
    bend = along(down, direction, -dot(down, direction));
  }
  const bendLength = length(bend) || 1;
  bend = { x: bend.x / bendLength, y: bend.y / bendLength, z: bend.z / bendLength };
  // The elbow lies on the circle where the two bones meet: law of cosines at the shoulder.
  const cosine = (upper * upper + reach * reach - lower * lower) / (2 * upper * reach);
  const forward = upper * Math.max(-1, Math.min(1, cosine));
  const out = Math.sqrt(Math.max(0, upper * upper - forward * forward));
  return {
    elbow: along(along(shoulder, direction, forward), bend, out),
    wrist: along(shoulder, direction, reach),
  };
}

/** Turns a bone by the shortest arc that takes `from` (a world direction) onto `to`. */
function turnBone(node: GraphNode, from: Point, to: Point): void {
  FROM.set(from.x, from.y, from.z).normalize();
  TO.set(to.x, to.y, to.z).normalize();
  TURN.setFromDirections(FROM, TO);
  node.setRotation(TURNED.mul2(TURN, node.getRotation()));
}

function pointOf(node: GraphNode): Point {
  const { x, y, z } = node.getPosition();
  return { x, y, z };
}

export type Side = 'Left' | 'Right';

/**
 * Where a reaching elbow points, in the rig's frame (+X the person's left): down and a little
 * out to its side, as a seated person's elbows hang. The clip's own elbow is no guide once a
 * wheel stands higher or closer than the one it was made for: it could swing up like a wing.
 */
export function elbowPole(side: Side): Point {
  return { x: side === 'Left' ? 0.4 : -0.4, y: -1, z: 0 };
}

/**
 * The wrist of a side of the rig under `root` reaches `target` (world): the upper arm and the
 * forearm turn, and the hand keeps the world rotation it had, so its grip reads the same.
 * Returns false when the rig has no such arm.
 */
export function reachArm(root: GraphNode, side: Side, target: Point): boolean {
  const arm = root.findByName(`${BONE_PREFIX}${side}Arm`);
  const fore = root.findByName(`${BONE_PREFIX}${side}ForeArm`);
  const hand = root.findByName(`${BONE_PREFIX}${side}Hand`);
  if (arm === null || fore === null || hand === null) return false;
  const shoulder = pointOf(arm);
  const elbow = pointOf(fore);
  const wrist = pointOf(hand);
  const solved = twoBoneReach(shoulder, elbow, wrist, target, elbowPole(side));
  const grip = hand.getRotation().clone();
  turnBone(arm, sub(elbow, shoulder), sub(solved.elbow, shoulder));
  const movedElbow = pointOf(fore);
  turnBone(fore, sub(pointOf(hand), movedElbow), sub(solved.wrist, movedElbow));
  hand.setRotation(grip);
  return true;
}

/**
 * The way a hand points (wrist to the knuckles of the middle finger), in world space, or
 * undefined when the rig has no such hand.
 */
export function handDirection(root: GraphNode, side: Side): Point | undefined {
  const hand = root.findByName(`${BONE_PREFIX}${side}Hand`);
  const knuckle = root.findByName(`${BONE_PREFIX}${side}HandMiddle1`);
  if (hand === null || knuckle === null) return undefined;
  const way = sub(pointOf(knuckle), pointOf(hand));
  const size = length(way);
  return size < 1e-6 ? undefined : { x: way.x / size, y: way.y / size, z: way.z / size };
}
