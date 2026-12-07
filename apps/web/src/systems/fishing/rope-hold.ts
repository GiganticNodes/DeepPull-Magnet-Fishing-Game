import { STROKE_SECONDS, type Point3 } from './line-path.ts';
import type { RigStage } from './rig-stage.ts';

/**
 * How the angler holds the rope between the throw and the pull (presentation only, never game
 * state): pure math on plain numbers for the figure's arm layer (`hold-pose.ts`) and its tests.
 *
 * The `fish_payout` clip reaches the right arm out to its full length (the elbow locked straight
 * and the hand bent down at the wrist), which reads as a broken arm from behind. While the thrown
 * magnet flies and sinks the right arm is posed by a two-bone solve instead: the fist holds the
 * rope in front of the right hip at about waist height, the elbow bent and pointing down, out, and
 * back the way an elbow bends, never past straight. Each wrist is held within a natural bend of
 * its forearm whatever the clip does, and the trunk leans back a little while the angler pulls
 * hand over hand. Nothing here reads or decides an outcome: it follows the cast's stage.
 *
 * Directions are in the body frame of the model: +x the angler's left, +y up, +z forward. Hand
 * targets are the wrist from the shoulder joint in arm lengths (upper arm plus forearm).
 */

const DEG = Math.PI / 180;

/** The right wrist while it holds the rope, from the right shoulder, in arm lengths. */
export const HOLD_WRIST: Readonly<Point3> = { x: -0.16, y: -0.6, z: 0.5 };
/** Where the right elbow points while it holds: down, out to the right, and a little back. */
export const HOLD_POLE: Readonly<Point3> = { x: -0.45, y: -1, z: -0.35 };
/** The solve never reaches further than this share of the arm's length: the elbow stays soft. */
export const HOLD_REACH = 0.94;
/** The hold's slow sway with the breath, in arm lengths, and its period in seconds. */
export const HOLD_SWAY = 0.012;
export const HOLD_SWAY_SECONDS = 3.2;

/** The elbow's bend (0 straight) kept by every posed stage, in radians. */
export const ELBOW_FLEX_MIN = 12 * DEG;
export const ELBOW_FLEX_MAX = 145 * DEG;
/** The most a hand bends away from its forearm's line while the angler fishes, in radians. */
export const WRIST_MAX = 40 * DEG;
/** The upper arm is never raised further than this from hanging straight down, in radians. */
export const SHOULDER_RAISE_MAX = 150 * DEG;

/** The hold comes in this long after the release and takes this long to come in, seconds. */
export const HOLD_IN_START = 0;
export const HOLD_IN_SECONDS = 0.4;
/** And goes out over this long when the line tightens and the pull clip takes the arms. */
export const HOLD_OUT_SECONDS = 0.35;

/** How far the trunk leans back while the angler pulls hand over hand, in radians. */
export const LEAN_BACK = 7 * DEG;
/** Seconds the lean takes to come in as the line tightens, and to go as the lift begins. */
export const LEAN_IN_SECONDS = 0.6;
export const LEAN_OUT_SECONDS = 0.4;
/** The lean rocks with each pull of the hands (`STROKE_SECONDS`): its share of the lean. */
export const LEAN_ROCK = 0.35;

/**
 * Seconds into `surface` at which the hands stop pulling hand over hand and the last lift of
 * the magnet up to the hand begins (`fish_lift`). The surface stage lasts `SURFACE_SECONDS`.
 */
export const LIFT_AT_SECONDS = 1.8;

function smooth(t: number): number {
  const k = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  return k * k * (3 - 2 * k);
}

/** How much of the right-arm hold shows in a stage `seconds` after it began, 0 to 1. */
export function holdWeight(stage: RigStage | 'rest', seconds: number): number {
  switch (stage) {
    case 'flight':
      return smooth((seconds - HOLD_IN_START) / HOLD_IN_SECONDS);
    case 'sink':
      return 1;
    case 'tighten':
    case 'slack':
      // The line tightens, or a failed cast's empty line comes back in: the pull takes the arms.
      return 1 - smooth(seconds / HOLD_OUT_SECONDS);
    default:
      return 0;
  }
}

/** The lean at `share` of its full depth, rocking by `rock` (the rock comes in with the lean). */
function leaned(share: number, rock: number): number {
  return LEAN_BACK * share * (1 + rock * share);
}

/**
 * How far the trunk leans back in a stage `seconds` after it began, radians (> 0 back). The rock
 * with each pull follows `clock` (seconds on a clock that runs on through the stages, so the
 * lean carries on from one stage to the next without a jump); `left` is the time until the stage
 * ends where it is known (the empty line's `slack`), so the lean is gone when the angler rests.
 * The lean comes in as the line tightens (or the empty line comes in) and goes as the lift
 * begins, the magnet sticks, or a hazard blows: never a jump from one frame to the next.
 */
export function leanBack(
  stage: RigStage | 'rest',
  seconds: number,
  still = false,
  clock = seconds,
  left = Number.POSITIVE_INFINITY,
): number {
  const rock = still ? 0 : LEAN_ROCK * Math.sin((2 * Math.PI * clock) / STROKE_SECONDS);
  switch (stage) {
    case 'tighten':
      return leaned(smooth(seconds / LEAN_IN_SECONDS), rock);
    case 'pull':
      return leaned(1, rock);
    case 'slack':
      return leaned(
        smooth(seconds / LEAN_IN_SECONDS) * (1 - smooth(1 - left / LEAN_OUT_SECONDS)),
        rock,
      );
    case 'surface':
      return leaned(1 - smooth((seconds - LIFT_AT_SECONDS) / LEAN_OUT_SECONDS), rock);
    case 'stuck':
    case 'blast':
      return leaned(1 - smooth(seconds / LEAN_OUT_SECONDS), rock);
    default:
      return 0;
  }
}

/** True while both hands work the line in hand over hand (the lift at the surface excepted). */
export function handsPull(stage: RigStage | 'rest', seconds: number): boolean {
  switch (stage) {
    case 'tighten':
    case 'pull':
    case 'stuck':
    case 'slack':
      return true;
    case 'surface':
      return seconds < LIFT_AT_SECONDS;
    default:
      return false;
  }
}

/**
 * True while the rope's spare end lies coiled at the angler's feet instead of in the left hand:
 * from the moment the line tightens. It stays down through the lift and a disappointing result,
 * whose turned-out hands hold no rope, until the angler rests again. When the find comes up
 * (`holdsFind`, a catch or a defused hazard), the left hand takes the coil back as the result
 * shows: the held lift (`fish_lift`) brings that hand back to the coil at the hip while the fist
 * holds the magnet up in front.
 */
export function coilAtFeet(stage: RigStage | 'rest', holdsFind = false): boolean {
  switch (stage) {
    case 'tighten':
    case 'pull':
    case 'stuck':
    case 'slack':
    case 'surface':
    case 'giveUp':
    case 'blast':
      return true;
    case 'show':
      return !holdsFind;
    default:
      return false;
  }
}

/** Slack of the tail held between the hands: a share of their distance, plus meters. */
export const TAIL_HAND_SHARE = 1.1;
export const TAIL_HAND_EXTRA = 0.35;
/** Slack of the tail from the coil at the feet up to the hands, meters past its ends' distance. */
export const TAIL_FEET_EXTRA = 0.45;

/**
 * The length of the rope's tail whose ends are `span` meters apart, with `grounded` (0 to 1) of
 * the way from the left hand to the coil at the feet: always longer than the span, so it sags
 * between the hands or lies on the ground at the feet and never pulls straight.
 */
export function tailLength(span: number, grounded: number): number {
  const s = Number.isFinite(span) ? Math.max(0, span) : 0;
  const g = Math.min(1, Math.max(0, Number.isFinite(grounded) ? grounded : 0));
  return (s * TAIL_HAND_SHARE + TAIL_HAND_EXTRA) * (1 - g) + (s + TAIL_FEET_EXTRA) * g;
}

/** The right wrist's hold target from the shoulder `seconds` into it, arm lengths, into `out`. */
export function holdWrist(out: Point3, seconds: number, still = false): Point3 {
  const sway = still ? 0 : Math.sin((2 * Math.PI * seconds) / HOLD_SWAY_SECONDS);
  out.x = HOLD_WRIST.x + HOLD_SWAY * 0.5 * sway;
  out.y = HOLD_WRIST.y + HOLD_SWAY * sway;
  out.z = HOLD_WRIST.z;
  return out;
}

// --- vector helpers on plain points ----------------------------------------------------------

function length3(x: number, y: number, z: number): number {
  return Math.hypot(x, y, z);
}

/** The angle between two directions, radians (0 for a zero vector). */
export function angleBetween(a: Point3, b: Point3): number {
  const la = length3(a.x, a.y, a.z);
  const lb = length3(b.x, b.y, b.z);
  if (la < 1e-9 || lb < 1e-9) return 0;
  const cos = (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb);
  return Math.acos(Math.min(1, Math.max(-1, cos)));
}

/** The elbow's bend, radians: 0 for a straight arm, larger as the forearm folds in. */
export function elbowFlexion(shoulder: Point3, elbow: Point3, wrist: Point3): number {
  const upper = { x: elbow.x - shoulder.x, y: elbow.y - shoulder.y, z: elbow.z - shoulder.z };
  const fore = { x: wrist.x - elbow.x, y: wrist.y - elbow.y, z: wrist.z - elbow.z };
  return angleBetween(upper, fore);
}

/**
 * How far the elbow stands out from the line between the shoulder and the wrist toward `pole`
 * (meters along the pole's direction): positive for an elbow bent the way the pole says, about
 * zero for a straight arm, negative for one bent backward.
 */
export function elbowToward(shoulder: Point3, elbow: Point3, wrist: Point3, pole: Point3): number {
  const dx = wrist.x - shoulder.x;
  const dy = wrist.y - shoulder.y;
  const dz = wrist.z - shoulder.z;
  const span = length3(dx, dy, dz) || 1;
  const ux = dx / span;
  const uy = dy / span;
  const uz = dz / span;
  const ex = elbow.x - shoulder.x;
  const ey = elbow.y - shoulder.y;
  const ez = elbow.z - shoulder.z;
  const along = ex * ux + ey * uy + ez * uz;
  const ox = ex - ux * along;
  const oy = ey - uy * along;
  const oz = ez - uz * along;
  const pl = length3(pole.x, pole.y, pole.z) || 1;
  return (ox * pole.x + oy * pole.y + oz * pole.z) / pl;
}

/**
 * The two-bone solve of an arm, written into `elbow` and `wrist`: the wrist goes to `target`
 * (held within `reach` of the arm's full length, and no nearer than the fold allows), and the
 * elbow bends toward `pole`, square to the line from the shoulder to the wrist. `upper` and
 * `lower` are the bone lengths, meters.
 */
export function solveArm(
  elbow: Point3,
  wrist: Point3,
  shoulder: Point3,
  target: Point3,
  pole: Point3,
  upper: number,
  lower: number,
  reach = HOLD_REACH,
): void {
  let dx = target.x - shoulder.x;
  let dy = target.y - shoulder.y;
  let dz = target.z - shoulder.z;
  let distance = length3(dx, dy, dz);
  if (distance < 1e-6) {
    dx = 0;
    dy = -1;
    dz = 0;
    distance = 1;
  }
  const ux = dx / distance;
  const uy = dy / distance;
  const uz = dz / distance;
  // The fold is held between its softest and its tightest bend.
  const longest = (upper + lower) * Math.min(reach, Math.cos(ELBOW_FLEX_MIN / 2));
  const shortest = Math.sqrt(
    Math.max(
      0,
      upper * upper + lower * lower - 2 * upper * lower * Math.cos(Math.PI - ELBOW_FLEX_MAX),
    ),
  );
  const span = Math.min(longest, Math.max(shortest, distance));
  if (!(span > 1e-9)) {
    // An arm without length (a skeleton not posed yet): everything at the shoulder, no NaN.
    elbow.x = wrist.x = shoulder.x;
    elbow.y = wrist.y = shoulder.y;
    elbow.z = wrist.z = shoulder.z;
    return;
  }
  wrist.x = shoulder.x + ux * span;
  wrist.y = shoulder.y + uy * span;
  wrist.z = shoulder.z + uz * span;
  // The elbow on the circle of the fold, toward the pole.
  const along = (upper * upper - lower * lower + span * span) / (2 * span);
  const height = Math.sqrt(Math.max(0, upper * upper - along * along));
  const pAlong = pole.x * ux + pole.y * uy + pole.z * uz;
  let px = pole.x - ux * pAlong;
  let py = pole.y - uy * pAlong;
  let pz = pole.z - uz * pAlong;
  let pl = length3(px, py, pz);
  if (pl < 1e-6) {
    // A pole along the arm: any square direction will do; take the one nearest down.
    px = -ux * uy;
    py = 1 - uy * uy;
    pz = -uz * uy;
    pl = length3(px, py, pz) || 1;
    px = -px;
    py = -py;
    pz = -pz;
  }
  elbow.x = shoulder.x + ux * along + (px / pl) * height;
  elbow.y = shoulder.y + uy * along + (py / pl) * height;
  elbow.z = shoulder.z + uz * along + (pz / pl) * height;
}

/**
 * The share of a hand's bend away from its forearm to take back so it stays within `WRIST_MAX`,
 * as an angle in radians to turn it back by (0 when it is within).
 */
export function wristExcess(fore: Point3, hand: Point3, limit = WRIST_MAX): number {
  return Math.max(0, angleBetween(fore, hand) - limit);
}
