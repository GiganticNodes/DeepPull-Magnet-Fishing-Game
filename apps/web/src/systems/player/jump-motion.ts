import { JUMP_SPEED } from './jump.ts';
import { jogShare } from './player-clips.ts';

/**
 * The motion of the body in a jump on foot (presentation only: nothing here reaches the chain).
 * The on foot rig moves the body by physics (`jump.ts`, `jump-step.ts`); this reads what that
 * physics does every frame (the phase, the real vertical speed, the ground contact, the touchdown
 * speed) and turns it into the pose a real person makes, as a handful of channels that
 * `jump-pose.ts` lays over the idle or the gait clip:
 *
 * - Anticipation (the wind-up): the knees and hips bend and the arms swing back; the legs start
 *   to straighten before the body leaves the ground.
 * - Takeoff: the feet stay on the ground until the legs are straight (`pin`), rolling onto the
 *   toes, while the arms swing forward and up.
 * - In the air: the knees draw up on the way up, most at the top of the arc, and reach down for
 *   the ground on the way down, by the real vertical speed (rising, apex, falling), not a clock;
 *   the arms come out a little for balance.
 * - Landing: the hips keep going down after touchdown and stop over a depth that grows with the
 *   touchdown speed (the fall height), then the body stands up into the idle, the walk, or the run.
 *
 * A running jump keeps the run's stride and arms (the gait is held in the air, `holdGait`), leans
 * forward, crouches less before the takeoff, and rolls through a shallower landing.
 *
 * Every change of state starts from the channels as they were (a short blend), so nothing ever
 * snaps. Pure: no engine, no allocation per frame.
 */

/** Gravity on the player (the walk's own), meters per second squared. */
const GRAVITY = 9.81;

/** What the physics of the jump says this frame (`playerJump`, plus the figure's ground speed). */
export interface JumpFacts {
  /** False where no jump pose may show: swimming, climbing out, wading chest deep, in a vehicle. */
  readonly enabled: boolean;
  /** The physics phase of the jump (`JumpPhase` of `jump.ts`). */
  readonly phase: 'ground' | 'windup' | 'air' | 'land';
  /** True while in the air from a jump, false after walking off an edge. */
  readonly jumped: boolean;
  /** The body's speed down, meters per second (negative while it rises). */
  readonly fallSpeed: number;
  /** The character controller stood the body on ground after the last physics step. */
  readonly grounded: boolean;
  /** The speed down at the last touchdown, meters per second. */
  readonly landSpeed: number;
  /** How many touchdowns there were: a new one starts a landing. */
  readonly landings: number;
  /** The wind-up of the jump under way, seconds. */
  readonly windup: number;
  /** The figure's ground speed, meters per second. */
  readonly groundSpeed: number;
}

/** The pose channels `jump-pose.ts` lays over the clip. Every value is 0 at rest. */
export interface JumpPose {
  /** True while any channel moves the figure (false: the clip shows as it is). */
  active: boolean;
  /** How far the hips drop, the feet staying where the clip put them, meters. */
  crouch: number;
  /** The pelvis tips forward, radians. */
  tilt: number;
  /** The trunk leans forward over the spine, radians (> 0 forward). */
  lean: number;
  /** How far the feet draw up toward the hips, meters (the knees bend). */
  lift: number;
  /** 0 to 1: the feet held on the ground they pushed off from, while the legs straighten. */
  pin: number;
  /** True while the push-off ground is measured (the wind-up). */
  measure: boolean;
  /** Toes pointed down, radians (> 0 toes down). */
  toe: number;
  /** 0 to 1: the foot turns about the ball (heel up, toes on the ground) instead of the ankle. */
  pivot: number;
  /** Both arms swing about the shoulders, radians (> 0 forward and up, < 0 back). */
  swing: number;
  /** Both arms out from the sides, radians. */
  spread: number;
  /** Both elbows bend further, radians. */
  elbow: number;
  /** True while the gait clip holds its stride instead of running on (a running jump in the air). */
  holdGait: boolean;
  /** True while the jump keeps the gait as its clip, false while it keeps the idle; undefined: free. */
  gaitBase: boolean | undefined;
}

export type JumpState = 'rest' | 'windup' | 'air' | 'land';

/** A body falling faster than this without a jump shows the fall (a kerb never does), m/s. */
export const FALL_POSE_SPEED = 1.5;
/** A touchdown slower than this outside a jump or a fall bends nothing (a step down), m/s. */
export const STEP_LAND_SPEED = 2;

/** The deepest landing crouch, meters: reached at 6 m/s down (a fall of about 1.8 m). */
export const MAX_LAND_CROUCH = 0.26;

/**
 * How deep the hips go after a touchdown at `speed` meters per second down, meters: about 4 cm
 * off a kerb, 11 cm after a jump on flat ground (3 m/s), 18 cm after a 1 m drop, the deepest
 * crouch from about 1.8 m. Grows with the speed, so with the square root of the fall height.
 */
export function landCrouch(speed: number): number {
  if (!Number.isFinite(speed)) return 0;
  return Math.min(MAX_LAND_CROUCH, Math.max(0, 0.05 * speed - 0.04));
}

/** How hard a touchdown is for the arms and the trunk, 0 (a jump on flat ground) to 1. */
export function landStrain(speed: number): number {
  if (!Number.isFinite(speed)) return 0;
  return Math.min(1, Math.max(0, (speed - 2.5) / 4.5));
}

/** The timing of a landing: down (the hips stop over the crouch), held, and up again, seconds. */
export interface LandTiming {
  readonly down: number;
  readonly hold: number;
  readonly up: number;
}

/**
 * The timing of a landing `depth` meters deep at `speed` m/s down: the hips decelerate evenly from
 * the touchdown speed to a stop at the bottom (so the drop goes on at the speed it came with),
 * rest there a moment longer the harder it was, and stand up in a time that grows with the depth.
 */
export function landTiming(depth: number, speed: number, running = 0): LandTiming {
  const d = Math.max(0, depth);
  const v = Math.max(0.5, Number.isFinite(speed) ? speed : 0.5);
  const down = Math.min(0.15, Math.max(0.05, (2 * d) / v));
  const hold = 0.02 + 0.08 * landStrain(v);
  const up = (0.16 + 1.1 * d) * (1 - 0.25 * running);
  return { down, hold, up };
}

/** The crouch of a landing at `seconds` after touchdown, meters (0 once it is over). */
export function landCurve(seconds: number, depth: number, timing: LandTiming): number {
  const t = Math.max(0, seconds);
  if (t < timing.down) {
    const left = 1 - t / timing.down;
    return depth * (1 - left * left);
  }
  if (t < timing.down + timing.hold) return depth;
  return depth * (1 - smooth(0, timing.up, t - timing.down - timing.hold));
}

/** The whole length of a landing, seconds. */
export function landLength(timing: LandTiming): number {
  return timing.down + timing.hold + timing.up;
}

/** Hermite smooth step of `x` from `edge0` to `edge1`, 0 to 1. */
export function smooth(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x < edge0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** The share of a run in the jump, 0 (standing or walking) to 1 (the run), by the ground speed. */
export function runShare(groundSpeed: number): number {
  return jogShare(Number.isFinite(groundSpeed) ? groundSpeed : 0, true);
}

/** The figure walks (the gait clip) at or above this ground speed when a jump starts, m/s. */
const GAIT_FROM_SPEED = 0.5;

/** How long the channels blend from where they were into a new state, seconds, by the entry. */
const BLEND_INTO_WINDUP_FROM_LAND = 0.06;
const BLEND_INTO_FALL = 0.15;
const BLEND_INTO_LAND = 0.06;
const BLEND_TO_REST = 0.15;

/** The channels a state asks for, without the blend from the last state. */
interface Channels {
  crouch: number;
  tilt: number;
  lean: number;
  lift: number;
  pin: number;
  toe: number;
  pivot: number;
  swing: number;
  spread: number;
  elbow: number;
}

const CHANNELS: readonly (keyof Channels)[] = [
  'crouch',
  'tilt',
  'lean',
  'lift',
  'pin',
  'toe',
  'pivot',
  'swing',
  'spread',
  'elbow',
];

function zero(out: Channels): Channels {
  for (const key of CHANNELS) out[key] = 0;
  return out;
}

/** The pelvis tips forward this much per meter of crouch, radians. */
const TILT_PER_CROUCH = 0.9;
/** The legs straighten against the ground this long after the body left it, seconds. */
const PUSH_SECONDS = 0.08;
/** The arms finish their forward swing this long after the body left the ground, seconds. */
const SWING_AFTER_LAUNCH = 0.16;

/**
 * The jump motion of one figure, stepped every drawn frame with what the physics says
 * (`JumpFacts`); `pose` holds the channels for `jump-pose.ts`.
 */
export class JumpMotion {
  readonly pose: JumpPose = {
    active: false,
    crouch: 0,
    tilt: 0,
    lean: 0,
    lift: 0,
    pin: 0,
    measure: false,
    toe: 0,
    pivot: 0,
    swing: 0,
    spread: 0,
    elbow: 0,
    holdGait: false,
    gaitBase: undefined,
  };

  private stateNow: JumpState = 'rest';
  /** Seconds in the state. */
  private seconds = 0;
  /** Seconds since the wind-up began (the takeoff's own clock, on through the first of the air). */
  private takeoff = Number.POSITIVE_INFINITY;
  private windup = 0.1;
  /** The share of a run in this jump, 0 to 1, fixed at its start. */
  private run = 0;
  private jumped = false;
  private gait = false;
  /** The touchdown counter last seen; NaN before the first frame. */
  private landings = Number.NaN;
  private landDepth = 0;
  private landStrainNow = 0;
  private landTimingNow: LandTiming = { down: 0.05, hold: 0.02, up: 0.16 };
  /** The vertical speed as the physics gave it last, and the seconds since it changed. */
  private rawSpeed = 0;
  private sinceRaw = 0;
  /** The channels as they were when the state began, and how long the blend from them lasts. */
  private readonly from: Channels = zero({} as Channels);
  private blend = 0;
  private readonly target: Channels = zero({} as Channels);
  private readonly takeoffScratch: Channels = zero({} as Channels);

  /** The state now. */
  get state(): JumpState {
    return this.stateNow;
  }

  /** Back to rest at once (a stand up somewhere else, a vehicle). */
  reset(): void {
    this.stateNow = 'rest';
    this.seconds = 0;
    this.takeoff = Number.POSITIVE_INFINITY;
    this.blend = 0;
    zero(this.from);
    zero(this.target);
    for (const key of CHANNELS) this.pose[key] = 0;
    this.pose.holdGait = false;
    this.pose.gaitBase = undefined;
    this.pose.active = false;
  }

  /** Advances by `delta` seconds of drawn time with the physics facts of this frame. */
  update(facts: JumpFacts, delta: number): JumpPose {
    const dt = Number.isFinite(delta) && delta > 0 ? Math.min(delta, 0.1) : 0;
    this.seconds += dt;
    this.takeoff += dt;
    // The vertical speed between two physics steps: the physics gives it once a step, the
    // figure is drawn more often, so it runs on under gravity until the next value.
    if (facts.fallSpeed !== this.rawSpeed) {
      this.rawSpeed = Number.isFinite(facts.fallSpeed) ? facts.fallSpeed : 0;
      this.sinceRaw = 0;
    } else {
      this.sinceRaw += dt;
    }
    const newLanding = Number.isFinite(this.landings) && facts.landings !== this.landings;
    this.landings = facts.landings;
    this.advance(facts, newLanding);
    this.channels(facts);
    return this.pose;
  }

  /** The state machine: what the physics says moves the state on. */
  private advance(facts: JumpFacts, newLanding: boolean): void {
    if (!facts.enabled) {
      if (this.stateNow !== 'rest') this.enter('rest', BLEND_TO_REST);
      return;
    }
    const falling =
      facts.phase === 'air' ||
      (facts.phase === 'ground' && !facts.grounded && facts.fallSpeed > FALL_POSE_SPEED);
    switch (this.stateNow) {
      case 'rest':
      case 'land':
        if (facts.phase === 'windup') {
          this.startWindup(facts);
          return;
        }
        if (this.stateNow === 'land' && newLanding) {
          // A second touchdown while still landing (a hop down a step): land again from here.
          this.startLanding(facts.landSpeed);
          return;
        }
        if (falling && (facts.phase === 'air' || this.stateNow === 'rest')) {
          this.startAir(facts, facts.jumped);
          return;
        }
        if (this.stateNow === 'rest' && newLanding && facts.landSpeed >= STEP_LAND_SPEED) {
          this.startLanding(facts.landSpeed);
          return;
        }
        if (this.stateNow === 'land' && this.seconds >= landLength(this.landTimingNow)) {
          this.enter('rest', BLEND_TO_REST);
        }
        return;
      case 'windup':
        if (facts.phase === 'air') {
          // Leaving the ground: the takeoff clock runs on, so the push goes on without a seam.
          this.jumped = true;
          this.stateNow = 'air';
          this.seconds = 0;
          this.blend = 0;
          return;
        }
        if (facts.phase !== 'windup') this.enter('rest', BLEND_TO_REST);
        return;
      case 'air':
        // On ground without a touchdown counted (the body stood up elsewhere): land from here.
        // Standing, the rig still reports one step of gravity as the speed down, so the sign of
        // the speed says nothing.
        if (newLanding || (facts.grounded && facts.phase !== 'air')) {
          this.startLanding(newLanding ? facts.landSpeed : Math.max(this.rawSpeed, 0));
          return;
        }
        if (facts.phase === 'windup') this.startWindup(facts);
        return;
    }
  }

  private startWindup(facts: JumpFacts): void {
    const from = this.stateNow;
    this.run = runShare(facts.groundSpeed);
    this.gait = facts.groundSpeed >= GAIT_FROM_SPEED;
    this.windup = Number.isFinite(facts.windup) && facts.windup > 0 ? facts.windup : 0.1;
    this.jumped = true;
    this.enter('windup', from === 'land' || from === 'air' ? BLEND_INTO_WINDUP_FROM_LAND : 0);
    this.takeoff = 0;
  }

  private startAir(facts: JumpFacts, jumped: boolean): void {
    this.jumped = jumped;
    if (this.stateNow === 'rest') {
      this.run = runShare(facts.groundSpeed);
      this.gait = facts.groundSpeed >= GAIT_FROM_SPEED;
    }
    this.takeoff = Number.POSITIVE_INFINITY;
    this.enter('air', BLEND_INTO_FALL);
  }

  private startLanding(speed: number): void {
    const v = Math.max(0, Number.isFinite(speed) ? speed : 0);
    // A running landing rolls on into the stride: the knees give less.
    this.landDepth = landCrouch(v) * (1 - 0.45 * this.run);
    this.landStrainNow = landStrain(v);
    this.landTimingNow = landTiming(this.landDepth, v, this.run);
    this.takeoff = Number.POSITIVE_INFINITY;
    this.enter('land', BLEND_INTO_LAND);
  }

  private enter(state: JumpState, blend: number): void {
    // The channels shown now are where the new state starts from.
    this.from.crouch = this.pose.crouch;
    this.from.tilt = this.pose.tilt;
    this.from.lean = this.pose.lean;
    this.from.lift = this.pose.lift;
    this.from.pin = this.pose.pin;
    this.from.toe = this.pose.toe;
    this.from.pivot = this.pose.pivot;
    this.from.swing = this.pose.swing;
    this.from.spread = this.pose.spread;
    this.from.elbow = this.pose.elbow;
    this.stateNow = state;
    this.seconds = 0;
    this.blend = blend;
  }

  /** The vertical speed now, meters per second down. */
  private get fallSpeed(): number {
    return this.rawSpeed + GRAVITY * Math.min(this.sinceRaw, 0.05);
  }

  private channels(facts: JumpFacts): void {
    const out = zero(this.target);
    const m = this.run;
    switch (this.stateNow) {
      case 'rest':
        break;
      case 'windup':
        this.takeoffChannels(out, m);
        break;
      case 'air':
        this.airChannels(out, m);
        break;
      case 'land':
        this.landChannels(out);
        break;
    }
    const share = this.blend > 0 ? smooth(0, this.blend, this.seconds) : 1;
    const pose = this.pose;
    pose.crouch = mix(this.from.crouch, out.crouch, share);
    pose.tilt = mix(this.from.tilt, out.tilt, share);
    pose.lean = mix(this.from.lean, out.lean, share);
    pose.lift = mix(this.from.lift, out.lift, share);
    pose.pin = mix(this.from.pin, out.pin, share);
    pose.toe = mix(this.from.toe, out.toe, share);
    pose.pivot = mix(this.from.pivot, out.pivot, share);
    pose.swing = mix(this.from.swing, out.swing, share);
    pose.spread = mix(this.from.spread, out.spread, share);
    pose.elbow = mix(this.from.elbow, out.elbow, share);
    pose.measure = this.stateNow === 'windup';
    // In the air the run's stride holds; on the ground the gait runs on.
    pose.holdGait = this.stateNow === 'air' && this.gait;
    pose.gaitBase = this.stateNow === 'windup' || this.stateNow === 'air' ? this.gait : undefined;
    let moving = false;
    for (const key of CHANNELS) {
      if (Math.abs(pose[key]) > 1e-5) moving = true;
    }
    pose.active = moving || this.stateNow !== 'rest';
    if (!facts.enabled) pose.holdGait = false;
  }

  /**
   * The wind-up and the push, by the takeoff clock (seconds since the wind-up began, on into the
   * air): the hips drop over the first 55 % of the wind-up and come back up from there, the heels
   * lift, and the legs finish straightening against the ground just after the body left it
   * (`PUSH_SECONDS`, the feet held there by `pin`); the arms go back, then swing forward and up
   * through the moment the feet leave the ground.
   */
  private takeoffChannels(out: Channels, m: number): void {
    const w = this.windup;
    const t = this.takeoff;
    const depth = mix(0.12, 0.045, m);
    const back = mix(-0.6, -0.15, m);
    const up = mix(1.05, 0.35, m);
    const launch = Math.max(0, t - w);
    const push = 1 - smooth(0, PUSH_SECONDS, launch);
    const load = smooth(0, 0.55 * w, t) - 0.6 * smooth(0.55 * w, w, t);
    out.crouch = depth * load * (1 - smooth(0, PUSH_SECONDS * 0.9, launch));
    out.tilt = TILT_PER_CROUCH * out.crouch;
    out.lean =
      mix(0.3, 0.12, m) * (out.crouch / depth) + mix(0.04, 0.16, m) * smooth(0.5 * w, w, t);
    out.toe = 0.35 * smooth(0.4 * w, w, t) + 0.15 * smooth(0, PUSH_SECONDS, launch);
    out.pin = push;
    out.pivot = push;
    const swing = smooth(0.6 * w, w + SWING_AFTER_LAUNCH, t);
    out.swing = back * smooth(0, 0.6 * w, t) + (up - back) * swing;
    out.elbow = 0.25 * smooth(0, 0.6 * w, t) + 0.15 * swing;
  }

  /**
   * In the air, by the vertical speed: `r` is -1 leaving the ground at a jump's speed, 0 at the
   * top, 1 coming back to the height it left from, more in a longer fall. The knees draw up most
   * around the top and reach down for the ground before the touchdown; the arms ease from the
   * takeoff's swing into balance; the trunk tips a little toward the landing.
   */
  private airChannels(out: Channels, m: number): void {
    const r = this.fallSpeed / JUMP_SPEED;
    if (!this.jumped) {
      // Off an edge: legs a little bent under the body, toes down a little, arms out to balance.
      out.lift = 0.04 * smooth(0, 0.5, r);
      out.toe = 0.12;
      out.lean = mix(0.08, 0.2, m);
      out.swing = mix(0.35, 0.25, m);
      out.spread = 0.1 + 0.4 * smooth(0, 0.6, r);
      out.elbow = 0.35;
      return;
    }
    const tuck = mix(0.15, 0.1, m);
    out.lift = tuck * smooth(-0.95, -0.35, r) * (1 - smooth(0.1, 0.7, r));
    out.toe = mix(0.5, 0.06, smooth(0.1, 0.75, r));
    out.lean = mix(0.06, 0.22, m) + 0.06 * smooth(0, 1, r);
    out.swing = mix(mix(0.55, 0.3, smooth(-0.2, 0.6, r)), 0.25, m);
    out.spread = mix(0.35, 0.18, m) * smooth(-0.4, 0.4, r);
    out.elbow = 0.4;
    if (!Number.isFinite(this.takeoff)) return;
    // Just off the ground the push and the arm swing of the takeoff go on, then hand over.
    const settle = smooth(this.windup + 0.06, this.windup + 0.3, this.takeoff);
    if (settle >= 1) return;
    const takeoff = this.takeoffScratch;
    this.takeoffChannels(zero(takeoff), m);
    const lift = out.lift;
    for (const key of CHANNELS) out[key] = mix(takeoff[key], out[key], settle);
    // The knees start to draw up as soon as the feet are off, whatever the arms do.
    out.lift = Math.max(out.lift, lift * (1 - takeoff.pin));
  }

  /** The landing: the hips go on down and stop, then stand up; arms and trunk take the weight. */
  private landChannels(out: Channels): void {
    const depth = this.landDepth;
    const timing = this.landTimingNow;
    const t = this.seconds;
    out.crouch = landCurve(t, depth, timing);
    out.tilt = TILT_PER_CROUCH * out.crouch;
    const k = this.landStrainNow;
    const total = landLength(timing);
    // The arms and the trunk follow the knees in, then let go as the body stands.
    const envelope = smooth(0, timing.down, t) * (1 - smooth(timing.down + timing.hold, total, t));
    out.lean = 0.1 * envelope + 1.4 * out.crouch;
    out.swing = (0.25 + 0.45 * k) * envelope;
    out.spread = (0.1 + 0.25 * k) * envelope;
    out.elbow = (0.2 + 0.25 * k) * envelope;
  }
}
