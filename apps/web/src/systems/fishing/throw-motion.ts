import type { Point3 } from './line-path.ts';

/**
 * How the angler throws the magnet, as a magnet fisher does it (presentation only, never game
 * state): holding the throw button swings the magnet on its short drop of rope at the right side
 * like a pendulum, each swing a little wider; letting go brings the arm back once more and
 * swings it forward and up, and the hand opens at the front. A short cast is a gentle underarm
 * lob, a long one a full swing with the chest turning into it. The magnet then flies on a true
 * ballistic arc under gravity to the landing point the game already chose, splashes, and sinks
 * through the water against its drag.
 *
 * Pure math on plain numbers: the rig and the figure call it every frame without allocating, and
 * the tests check it. Nothing here reads or decides an outcome: the landing point is the aimed
 * cell, and the timing only depends on the distance of the throw.
 */

/** Gravity, meters per second squared. */
export const GRAVITY = 9.81;

/** A throw this long or shorter is the gentlest lob, in meters. */
export const LOB_METERS = 3;
/** A throw this long or longer is the full swing, in meters. */
export const FULL_METERS = 30;

/**
 * How high above the water the hand lets go on a typical bank, in meters: the hand at about 1.1 m
 * over the feet, the feet about half a meter over the water. The flight time is planned with it;
 * the rig solves the real launch from where the magnet really is at the release.
 */
export const NOMINAL_RELEASE_HEIGHT = 1.6;

/** The launch angle of the gentlest lob and of the full swing, in radians. */
export const LOB_LAUNCH = (52 * Math.PI) / 180;
export const FULL_LAUNCH = (38 * Math.PI) / 180;

/** Seconds from letting go of the button to the hand opening: the gentlest lob, the full swing. */
export const LOB_BACK_SECONDS = 0.28;
export const FULL_BACK_SECONDS = 0.4;
export const LOB_FORWARD_SECONDS = 0.32;
export const FULL_FORWARD_SECONDS = 0.3;

/** Seconds the arm follows through after the release before the hands go back to the rope. */
export const FOLLOW_SECONDS = 0.75;

/** The sinking magnet: the time constant of the water's drag (s) and its steady sinking speed. */
export const SINK_DRAG_SECONDS = 0.09;
export const SINK_SPEED = 1.6;

function finite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, finite(value)));
}

/** A smooth step from 0 to 1. */
export function smooth(t: number): number {
  const k = clamp01(t);
  return k * k * (3 - 2 * k);
}

/** How hard the throw is, 0 for a gentle lob to 1 for a full swing, by its distance in meters. */
export function throwStrength(distance: number): number {
  return smooth((finite(distance) - LOB_METERS) / (FULL_METERS - LOB_METERS));
}

/** The launch angle of a throw of this strength, in radians: lobs go higher, full swings flatter. */
export function launchAngle(strength: number): number {
  return LOB_LAUNCH + (FULL_LAUNCH - LOB_LAUNCH) * clamp01(strength);
}

/** Seconds of the last swing back after the button is let go. */
export function backSwingSeconds(distance: number): number {
  const s = throwStrength(distance);
  return LOB_BACK_SECONDS + (FULL_BACK_SECONDS - LOB_BACK_SECONDS) * s;
}

/** Seconds of the swing forward that ends with the release. */
export function forwardSwingSeconds(distance: number): number {
  const s = throwStrength(distance);
  return LOB_FORWARD_SECONDS + (FULL_FORWARD_SECONDS - LOB_FORWARD_SECONDS) * s;
}

/** Seconds from letting go of the button to the magnet leaving the hand. */
export function releaseSeconds(distance: number): number {
  return backSwingSeconds(distance) + forwardSwingSeconds(distance);
}

/**
 * Seconds the magnet flies to land `distance` meters out, launched at the angle of its strength
 * from `NOMINAL_RELEASE_HEIGHT` over the water under real gravity: from `x = v cos(a) t` and
 * `y = h + v sin(a) t - g t^2 / 2 = 0`, `t = sqrt(2 (d tan(a) + h) / g)`.
 */
export function flightSeconds(distance: number): number {
  const d = Math.max(0, finite(distance));
  const angle = launchAngle(throwStrength(d));
  return Math.sqrt((2 * (d * Math.tan(angle) + NOMINAL_RELEASE_HEIGHT)) / GRAVITY);
}

/**
 * The magnet in flight `seconds` after the release, written into `out`: launched from `from` so
 * that it reaches `to` after `flight` seconds under gravity alone. Moves at a steady speed over
 * the ground and on a parabola in height, so it rises fast, slows at the top, and falls faster.
 */
export function ballisticPoint(
  out: Point3,
  from: Point3,
  to: Point3,
  flight: number,
  seconds: number,
): Point3 {
  const total = Math.max(1e-3, finite(flight, 1));
  const t = Math.min(total, Math.max(0, finite(seconds)));
  const share = t / total;
  // The upward launch speed that brings it down on `to` at `total`.
  const rise = (to.y - from.y + 0.5 * GRAVITY * total * total) / total;
  out.x = from.x + (to.x - from.x) * share;
  out.z = from.z + (to.z - from.z) * share;
  out.y = from.y + rise * t - 0.5 * GRAVITY * t * t;
  return out;
}

/** The speed the magnet hits the water at going down (m/s), from its drop and its flight time. */
export function entrySpeed(drop: number, flight: number): number {
  const total = Math.max(1e-3, finite(flight, 1));
  // The vertical speed at the end: (to.y - from.y) / T - g T / 2, with to.y - from.y = -drop.
  return Math.max(0, 0.5 * GRAVITY * total + finite(drop) / total);
}

/**
 * Meters the magnet has sunk `seconds` after it hit the water at `entry` m/s: the water's drag
 * takes the entry speed down to the steady sinking speed within a fraction of a second, so the
 * magnet plunges a little, then sinks steadily, and rests at `depth` (the bed).
 */
export function sinkDepth(seconds: number, entry: number, depth: number): number {
  const t = Math.max(0, finite(seconds));
  const plunge = Math.max(0, finite(entry) - SINK_SPEED) * SINK_DRAG_SECONDS;
  const sunk = SINK_SPEED * t + plunge * (1 - Math.exp(-t / SINK_DRAG_SECONDS));
  return Math.min(Math.max(0, finite(depth)), sunk);
}

// --- the figure: wind-up, throw, follow-through ------------------------------------------------

const DEG = Math.PI / 180;

/** Seconds of one swing back and forth of the arm while the button is held. */
export const SWING_PERIOD = 1.25;
/** The arm's swing at no power and at full power, either way, in radians. */
export const SWING_MIN = 12 * DEG;
export const SWING_MAX = 42 * DEG;
/** How far the elbow straightens from the ready pose for the swing, in radians. */
export const ELBOW_EXTEND = 65 * DEG;
/** How far the arm is held out from the side for the swing, so the magnet clears the leg. */
export const SWING_ABDUCT = 9 * DEG;
/** Seconds the swing layer takes to come in when the button is pressed. */
export const LAYER_IN_SECONDS = 0.18;

/**
 * The swing of the throw on top of the clip, in radians. `arm` swings the right arm about the
 * shoulder (> 0 forward), `elbow` straightens the elbow, `abduct` holds the arm out from the side,
 * `twist` turns the chest about the vertical (> 0 to the left, into a right-handed throw), `lean`
 * tips the trunk (> 0 forward), and `weight` (0 to 1) is how much of the layer shows.
 */
export interface SwingPose {
  arm: number;
  /** The arm's swing speed, radians per second (to carry a throw on from the wind-up). */
  armSpeed: number;
  elbow: number;
  abduct: number;
  twist: number;
  lean: number;
  weight: number;
}

export function restingSwing(): SwingPose {
  return { arm: 0, armSpeed: 0, elbow: 0, abduct: 0, twist: 0, lean: 0, weight: 0 };
}

/** The arm's angle at the end of the last swing back (< 0), by the throw's distance. */
export function backAngle(distance: number): number {
  return -(30 + 28 * throwStrength(distance)) * DEG;
}

/** The arm's angle when the hand opens (> 0, forward and up), by the throw's distance. */
export function releaseAngle(distance: number): number {
  return (45 + 55 * throwStrength(distance)) * DEG;
}

/** The chest's turn at the end of the swing back and at the release. */
function backTwist(strength: number): number {
  return -(8 + 14 * strength) * DEG;
}
function releaseTwist(strength: number): number {
  return (6 + 16 * strength) * DEG;
}
function backLean(strength: number): number {
  return -(2 + 3 * strength) * DEG;
}
function releaseLean(strength: number): number {
  return (5 + 9 * strength) * DEG;
}

/**
 * The wind-up while the button is held `held` seconds with the arc at `power` (0 to 1): the arm
 * swings back first, then forward, back and forth at `SWING_PERIOD`, each swing a little wider,
 * the chest turning a little with it. With `still` (reduced motion) the arm only draws back.
 */
export function windUpSwing(
  out: SwingPose,
  held: number,
  power: number,
  still: boolean,
): SwingPose {
  const t = Math.max(0, finite(held));
  const amplitude = SWING_MIN + (SWING_MAX - SWING_MIN) * clamp01(power);
  const omega = (2 * Math.PI) / SWING_PERIOD;
  const weight = smooth(t / LAYER_IN_SECONDS);
  if (still) {
    out.arm = -amplitude * 0.6;
    out.armSpeed = 0;
  } else {
    out.arm = -amplitude * Math.sin(omega * t);
    out.armSpeed = -amplitude * omega * Math.cos(omega * t);
  }
  out.elbow = ELBOW_EXTEND * weight;
  out.abduct = SWING_ABDUCT * weight;
  out.twist = 0.28 * out.arm;
  out.lean = 0.08 * out.arm;
  out.weight = weight;
  return out;
}

/** A cubic Hermite from value `a` with slope `va` to `b` with slope `vb` over `span` seconds. */
function hermite(a: number, va: number, b: number, vb: number, span: number, t: number): number {
  const u = clamp01(t / span);
  const u2 = u * u;
  const u3 = u2 * u;
  return (
    (2 * u3 - 3 * u2 + 1) * a +
    (u3 - 2 * u2 + u) * va * span +
    (-2 * u3 + 3 * u2) * b +
    (u3 - u2) * vb * span
  );
}

/** Where the arm comes from when the throw starts: its angle and speed then. */
export interface SwingStart {
  readonly arm: number;
  readonly armSpeed: number;
  readonly twist: number;
  readonly lean: number;
  /** How much of the layer showed then. */
  readonly weight: number;
}

/**
 * The throw `seconds` after the button was let go, for a throw `distance` meters long: from where
 * the wind-up left the arm (`start`), one last swing back that comes to rest at `backAngle`, then
 * the swing forward that speeds up to the release at `releaseAngle` (`releaseSeconds`). The chest
 * turns away on the back swing and into the throw, the trunk rocks back and then forward.
 */
export function throwSwing(
  out: SwingPose,
  seconds: number,
  distance: number,
  start: SwingStart,
): SwingPose {
  const s = throwStrength(distance);
  const back = backSwingSeconds(distance);
  const forward = forwardSwingSeconds(distance);
  const t = Math.max(0, finite(seconds));
  const fromArm = start.weight > 0 ? start.arm : 0;
  const fromSpeed = start.weight > 0 ? start.armSpeed : 0;
  const fromTwist = start.weight > 0 ? start.twist : 0;
  const fromLean = start.weight > 0 ? start.lean : 0;
  const weight = Math.max(clamp01(start.weight), smooth(t / LAYER_IN_SECONDS));
  out.elbow = ELBOW_EXTEND * weight;
  out.abduct = SWING_ABDUCT * weight;
  out.weight = weight;
  if (t < back) {
    out.arm = hermite(fromArm, fromSpeed, backAngle(distance), 0, back, t);
    const k = smooth(t / back);
    out.twist = fromTwist + (backTwist(s) - fromTwist) * k;
    out.lean = fromLean + (backLean(s) - fromLean) * k;
    const h = 1e-3;
    out.armSpeed =
      (hermite(fromArm, fromSpeed, backAngle(distance), 0, back, Math.min(back, t + h)) - out.arm) /
      h;
    return out;
  }
  // The swing forward speeds up all the way to the release: angle by the square of the time.
  const u = Math.min(1, (t - back) / forward);
  const from = backAngle(distance);
  const to = releaseAngle(distance);
  out.arm = from + (to - from) * u * u;
  out.armSpeed = (2 * (to - from) * u) / forward;
  const k = smooth(u);
  out.twist = backTwist(s) + (releaseTwist(s) - backTwist(s)) * k;
  out.lean = backLean(s) + (releaseLean(s) - backLean(s)) * k;
  return out;
}

/** How much further the arm carries on after the release: a lob a little, a full swing more. */
export function followAngle(distance: number): number {
  return (18 + 22 * throwStrength(distance)) * DEG;
}

/** The arm's swing speed at the release, radians per second. */
export function releaseSpeed(distance: number): number {
  return (2 * (releaseAngle(distance) - backAngle(distance))) / forwardSwingSeconds(distance);
}

/**
 * The follow-through `seconds` after the release: the arm carries on up by `followAngle`, its
 * release speed dying away, the chest finishes its turn, and the whole layer fades out over
 * `FOLLOW_SECONDS` as the hands go back to the rope.
 */
export function followSwing(out: SwingPose, seconds: number, distance: number): SwingPose {
  const s = throwStrength(distance);
  const t = Math.max(0, finite(seconds));
  const release = releaseAngle(distance);
  const speed = releaseSpeed(distance);
  // The arm slows like a spring let go at the release speed: it carries on by `followAngle`.
  const tau = followAngle(distance) / speed;
  out.arm = release + speed * tau * (1 - Math.exp(-t / tau));
  out.armSpeed = speed * Math.exp(-t / tau);
  const settle = 1 - Math.exp(-t / 0.2);
  out.twist = releaseTwist(s) + 5 * DEG * settle;
  out.lean = releaseLean(s) + 3 * DEG * settle;
  const weight = 1 - smooth(t / FOLLOW_SECONDS);
  out.elbow = ELBOW_EXTEND * weight;
  out.abduct = SWING_ABDUCT * weight;
  out.weight = weight;
  return out;
}

/** What the figure does with the magnet this frame, for the swing layer. */
export type SwingFacts =
  | { readonly kind: 'none' }
  /** The throw button held `held` seconds with the arc at `power`. */
  | { readonly kind: 'windUp'; readonly held: number; readonly power: number }
  /** `seconds` since the button was let go for a throw `distance` meters long; `id` names it. */
  | {
      readonly kind: 'throw';
      readonly id: number;
      readonly seconds: number;
      readonly distance: number;
    }
  /** `seconds` since the magnet left the hand. */
  | {
      readonly kind: 'follow';
      readonly id: number;
      readonly seconds: number;
      readonly distance: number;
    };

/** Seconds a change the motion does not carry on by itself (a throw called off) blends over. */
export const SWING_BLEND_SECONDS = 0.22;

const NONE: SwingFacts = { kind: 'none' };
const RESTING: SwingPose = restingSwing();

function copySwing(out: SwingPose, from: SwingPose): SwingPose {
  out.arm = from.arm;
  out.armSpeed = from.armSpeed;
  out.elbow = from.elbow;
  out.abduct = from.abduct;
  out.twist = from.twist;
  out.lean = from.lean;
  out.weight = from.weight;
  return out;
}

/**
 * The swing layer over time: the wind-up, the throw, and the follow-through, each carrying on
 * from the last. The throw starts from wherever the wind-up left the arm (captured once per
 * throw); anything else that changes the motion (a throw refused before it went, fishing put
 * away mid swing) blends from the last pose over `SWING_BLEND_SECONDS`. Pure: no engine.
 */
export class ThrowSwing {
  /** The pose of the last update. */
  readonly pose: SwingPose = restingSwing();
  private readonly target: SwingPose = restingSwing();
  private readonly from: SwingPose = restingSwing();
  private start: SwingStart = restingSwing();
  private startedFor = Number.NaN;
  private kind: SwingFacts['kind'] = 'none';
  /** Seconds since the last change that blends. */
  private blend = SWING_BLEND_SECONDS;

  /** One frame `delta` seconds long with what the figure does now. */
  update(facts: SwingFacts = NONE, delta: number, still = false): SwingPose {
    const dt = Number.isFinite(delta) ? Math.max(0, delta) : 0;
    if (facts.kind === 'throw' && facts.id !== this.startedFor) {
      // A new throw: from the pose the last frame showed, wind-up or not.
      this.startedFor = facts.id;
      this.start = { ...this.pose };
    }
    const carries =
      facts.kind === this.kind ||
      // A throw starts from the pose it captured, wound up or not.
      facts.kind === 'throw' ||
      (this.kind === 'throw' && facts.kind === 'follow') ||
      (this.kind === 'none' && facts.kind === 'windUp') ||
      (this.kind === 'follow' && facts.kind === 'none');
    if (!carries) {
      copySwing(this.from, this.pose);
      this.blend = 0;
    }
    this.kind = facts.kind;
    switch (facts.kind) {
      case 'windUp':
        windUpSwing(this.target, facts.held, facts.power, still);
        break;
      case 'throw':
        throwSwing(this.target, facts.seconds, facts.distance, this.start);
        break;
      case 'follow':
        followSwing(this.target, facts.seconds, facts.distance);
        break;
      case 'none':
        copySwing(this.target, RESTING);
        break;
    }
    this.blend += dt;
    if (this.blend >= SWING_BLEND_SECONDS) return copySwing(this.pose, this.target);
    const k = smooth(this.blend / SWING_BLEND_SECONDS);
    const a = this.from;
    const b = this.target;
    const out = this.pose;
    out.arm = a.arm + (b.arm - a.arm) * k;
    out.armSpeed = a.armSpeed + (b.armSpeed - a.armSpeed) * k;
    out.elbow = a.elbow + (b.elbow - a.elbow) * k;
    out.abduct = a.abduct + (b.abduct - a.abduct) * k;
    out.twist = a.twist + (b.twist - a.twist) * k;
    out.lean = a.lean + (b.lean - a.lean) * k;
    out.weight = a.weight + (b.weight - a.weight) * k;
    return out;
  }
}
