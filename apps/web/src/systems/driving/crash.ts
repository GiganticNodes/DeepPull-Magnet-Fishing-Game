/**
 * How a crash of the vehicle feels (off chain, presentation and driving physics only): the
 * vehicle meets a tree, a building, a post, a rock, or an ambient car; Rapier stops it, pushes
 * it back, or turns it aside, and this module decides how hard the hit was and what answers it:
 * a shake and a lurch of the chase camera, a short jolt of the body (the nose dips into the
 * obstacle), tires knocked into a slide for a moment, a crash sound, and a gentle drag while the
 * hull scrapes along a wall. Pure; the scene layer measures the contact
 * (`entities/vehicles/crash-reaction.ts`) and applies the answers.
 */

export interface Vector3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Below this speed into an obstacle (m/s) a touch is a nudge, not a crash. */
export const CRASH_MIN_SPEED = 1.8;
/**
 * Two vehicles that meet at this closing speed (m/s) or faster crash even when the heavier one
 * barely slows (a truck into a city car): the bang is heard. Slower, only the speed lost counts,
 * so a soft follow up bump of a car just pushed stays quiet.
 */
export const CAR_BANG_SPEED = 5;
/** At this speed into an obstacle (m/s), and above, a crash is as hard as it gets. */
export const CRASH_FULL_SPEED = 16;
/** A contact whose normal is steeper than this (its up share) is the ground, not an obstacle. */
export const GROUND_NORMAL_UP = 0.7;
/** Two crashes count as one when they come this close, in seconds (one hit, many contacts). */
export const CRASH_COOLDOWN_SECONDS = 0.35;
/** Sliding along a wall faster than this (m/s) scrapes. */
export const SCRAPE_MIN_SPEED = 1;
/** How fast a scrape slows the vehicle: the share of its speed lost per second. */
export const SCRAPE_DRAG = 0.9;
/** The nose dives into a full crash at this pitch rate, radians per second. */
export const JOLT_ANGULAR_SPEED = 0.9;
/** The largest offset of the shaken chase camera, in meters, and how fast it settles. */
export const SHAKE_METERS = 0.32;
export const SHAKE_SETTLE = 5.5;
/** A scrape shakes the camera this much of a full crash, while it lasts. */
export const SCRAPE_SHAKE = 0.12;
/**
 * The chase camera lurches on along the vehicle's way when it stops short: this many meters per
 * m/s the vehicle lost, at most `KICK_MAX_METERS`, then it swings back on a damped spring.
 */
export const KICK_METERS_PER_SPEED = 0.03;
export const KICK_MAX_METERS = 0.42;
/** The swing of the lurch: its angular frequency (rad/s) and damping ratio. */
const KICK_FREQUENCY = 13;
const KICK_DAMPING_RATIO = 0.42;
/** The lurch dips the camera by this share of its push along the way. */
const KICK_DIP = 0.35;
/**
 * A hard hit knocks the tires into a slide: their grip falls to this share of the road grip in a
 * full crash, then comes back over `TIRE_REGRIP_SECONDS`. The impact's sideways push and spin
 * then carry the vehicle aside instead of the tires stopping them within a few steps.
 */
export const TIRE_GRIP_FLOOR = 0.3;
export const TIRE_REGRIP_SECONDS = 0.7;
/** A crash this hard, or harder, knocks the tires fully into the slide. */
const TIRE_SLIDE_SEVERITY = 0.6;

/** True when a contact normal points along the ground's slope, so the contact is the ground. */
export function isGroundContact(normal: Vector3Like): boolean {
  return Math.abs(normal.y) >= GROUND_NORMAL_UP;
}

/**
 * The speed the vehicle lost into an obstacle during one step: its velocity before and after,
 * measured along the contact normal that points from the vehicle into the obstacle. Braking
 * alone never loses more than a few centimeters per second in one step, so anything above
 * `CRASH_MIN_SPEED` is the obstacle.
 */
export function impactSpeed(before: Vector3Like, after: Vector3Like, normal: Vector3Like): number {
  const into = (before.x - after.x) * normal.x + (before.z - after.z) * normal.z;
  const approach = before.x * normal.x + before.z * normal.z;
  // Never more than the vehicle was moving toward the obstacle.
  return Math.max(0, Math.min(into, approach));
}

/** How hard a crash is, from 0 (a nudge) to 1. */
export function crashSeverity(speed: number): number {
  if (speed < CRASH_MIN_SPEED) return 0;
  return Math.min(1, (speed - CRASH_MIN_SPEED) / (CRASH_FULL_SPEED - CRASH_MIN_SPEED) + 0.08);
}

/** The ground speed along a wall: the velocity without its part along the contact normal. */
export function slideSpeed(velocity: Vector3Like, normal: Vector3Like): number {
  const flat = Math.hypot(normal.x, normal.z);
  if (flat < 1e-6) return Math.hypot(velocity.x, velocity.z);
  const nx = normal.x / flat;
  const nz = normal.z / flat;
  const along = velocity.x * nx + velocity.z * nz;
  return Math.hypot(velocity.x - along * nx, velocity.z - along * nz);
}

/** The share of its ground speed a scraping vehicle keeps after one step. */
export function scrapeKeep(slide: number, step: number): number {
  return slide < SCRAPE_MIN_SPEED ? 1 : Math.exp(-SCRAPE_DRAG * step);
}

/**
 * The jolt of a crash as a change of the body's spin, radians per second: about the axis that
 * tips the top of the vehicle toward the obstacle, so the nose dips into a tree hit head on
 * and the body rocks in a side hit.
 */
export function joltSpin(normal: Vector3Like, severity: number): Vector3Like {
  const flat = Math.hypot(normal.x, normal.z);
  if (flat < 1e-6 || severity <= 0) return { x: 0, y: 0, z: 0 };
  const speed = JOLT_ANGULAR_SPEED * severity;
  // up x direction: (dz, 0, -dx).
  return { x: (normal.z / flat) * speed, y: 0, z: (-normal.x / flat) * speed };
}

/**
 * The closing speed of a hit on another moving body along the contact normal (from the vehicle
 * into it), m/s: what the two met at, not what the vehicle lost. The other body's velocity
 * before the step comes from the momentum the pair exchanged: `massRatio` is the vehicle's mass
 * over the other's (0 for a body that never yields, whose velocity is the same before and after).
 */
export function closingSpeed(
  before: Vector3Like,
  after: Vector3Like,
  otherAfter: Vector3Like,
  massRatio: number,
  normal: Vector3Like,
): number {
  const otherX = otherAfter.x + massRatio * (after.x - before.x);
  const otherZ = otherAfter.z + massRatio * (after.z - before.z);
  return Math.max(0, (before.x - otherX) * normal.x + (before.z - otherZ) * normal.z);
}

/**
 * The share of the road grip the tires have `since` seconds after a crash of `severity`: low
 * right after a hard hit, back to 1 over `TIRE_REGRIP_SECONDS` (eased, so the grip returns
 * smoothly). 1 without a crash.
 */
export function tireGripAfterCrash(severity: number, since: number): number {
  if (severity <= 0 || since >= TIRE_REGRIP_SECONDS || since < 0) return 1;
  const slide = Math.min(1, severity / TIRE_SLIDE_SEVERITY);
  const fade = 1 - since / TIRE_REGRIP_SECONDS;
  return 1 - (1 - TIRE_GRIP_FLOOR) * slide * fade * fade;
}

/**
 * The shake of the chase camera: a crash raises it, it settles by itself, and it moves the
 * camera along a few incommensurate waves, so it never repeats visibly. Reduced motion turns it
 * off entirely.
 */
export class CameraShake {
  private strength = 0;
  private time = 0;

  /** How strong the shake is now, from 0 to 1. */
  get level(): number {
    return this.strength;
  }

  /** A crash of this severity shakes at least this much. */
  hit(severity: number): void {
    this.strength = Math.min(1, Math.max(this.strength, severity));
  }

  /** Keeps a scrape's light shake going while it lasts. */
  rumble(level: number): void {
    this.strength = Math.max(this.strength, Math.min(1, level));
  }

  /** Advances the shake and writes this frame's offset of the camera, in meters. */
  sample(delta: number, out: { x: number; y: number; z: number }): void {
    this.time += delta;
    this.strength *= Math.exp(-SHAKE_SETTLE * delta);
    if (this.strength < 1e-3) this.strength = 0;
    const amplitude = SHAKE_METERS * this.strength * this.strength;
    const t = this.time;
    out.x = amplitude * (Math.sin(t * 37.1) * 0.6 + Math.sin(t * 59.3 + 1.3) * 0.4);
    out.y = amplitude * (Math.sin(t * 43.7 + 0.7) * 0.7 + Math.sin(t * 71.9 + 2.1) * 0.3);
    out.z = amplitude * (Math.sin(t * 31.3 + 2.9) * 0.6 + Math.sin(t * 53.9 + 0.4) * 0.4);
  }

  reset(): void {
    this.strength = 0;
  }
}

/** The damped swing's frequency. */
const KICK_DAMPED = KICK_FREQUENCY * Math.sqrt(1 - KICK_DAMPING_RATIO * KICK_DAMPING_RATIO);
/** When the swing first peaks, and the scale that makes that peak 1. */
const KICK_PEAK_TIME =
  Math.atan(Math.sqrt(1 - KICK_DAMPING_RATIO * KICK_DAMPING_RATIO) / KICK_DAMPING_RATIO) /
  KICK_DAMPED;
const KICK_SCALE =
  1 /
  (Math.exp(-KICK_DAMPING_RATIO * KICK_FREQUENCY * KICK_PEAK_TIME) *
    Math.sin(KICK_DAMPED * KICK_PEAK_TIME));

/** The lurch `time` seconds after the hit, as a share of its peak: 0, up to 1, a small swing back. */
export function kickShape(time: number): number {
  if (time <= 0) return 0;
  return (
    KICK_SCALE *
    Math.exp(-KICK_DAMPING_RATIO * KICK_FREQUENCY * time) *
    Math.sin(KICK_DAMPED * time)
  );
}

/**
 * The lurch of the chase camera in a crash: it carries on along the vehicle's way, dips, and
 * swings back on a damped spring (an exact impulse response, so it is the same at any frame
 * rate). A harder hit while one swings takes over. Reduced motion turns it off entirely.
 */
export class CameraKick {
  private dirX = 0;
  private dirZ = 0;
  private meters = 0;
  private since = Infinity;

  /** How far the lurch reaches at most now, meters (0 when settled). */
  get level(): number {
    return this.since === Infinity ? 0 : this.meters;
  }

  /**
   * A crash that changed the vehicle's ground velocity by (`lostX`, `lostZ`) m/s (after minus
   * before): the camera lurches against that change, along the way the vehicle was going.
   */
  hit(lostX: number, lostZ: number): void {
    const lost = Math.hypot(lostX, lostZ);
    if (lost < 1e-3) return;
    const meters = Math.min(KICK_MAX_METERS, lost * KICK_METERS_PER_SPEED);
    if (this.since !== Infinity && meters <= this.remaining()) return;
    this.dirX = -lostX / lost;
    this.dirZ = -lostZ / lost;
    this.meters = meters;
    this.since = 0;
  }

  /** Advances the lurch and writes this frame's offset of the camera, in meters. */
  sample(delta: number, out: { x: number; y: number; z: number }): void {
    if (this.since === Infinity) {
      out.x = 0;
      out.y = 0;
      out.z = 0;
      return;
    }
    this.since += delta;
    const reach = this.meters * kickShape(this.since);
    if (this.since * KICK_DAMPING_RATIO * KICK_FREQUENCY > 9) this.since = Infinity;
    out.x = this.dirX * reach;
    out.y = -Math.abs(reach) * KICK_DIP;
    out.z = this.dirZ * reach;
  }

  reset(): void {
    this.since = Infinity;
  }

  /** The reach left of the lurch under way: its envelope now. */
  private remaining(): number {
    const decay = Math.exp(-KICK_DAMPING_RATIO * KICK_FREQUENCY * this.since);
    return this.meters * decay;
  }
}

/** Debounces crashes: one hit gives many contacts over a few steps. */
export class CrashDebounce {
  private lastAt = -Infinity;
  private lastSeverity = 0;

  /**
   * True when a crash at `now` of `severity` is a new one: after the cooldown, or clearly
   * harder than the one just reported.
   */
  accept(severity: number, now: number): boolean {
    if (severity <= 0) return false;
    const fresh = now - this.lastAt >= CRASH_COOLDOWN_SECONDS;
    if (!fresh && severity < this.lastSeverity + 0.25) return false;
    this.lastAt = now;
    this.lastSeverity = severity;
    return true;
  }
}

/**
 * What the world reads of the latest crashes: the chase camera's shake and lurch, the tires'
 * grip (`vehicle-step.ts`), and the last hit, for the debug overlay. One vehicle exists; frame loops read it, the physics step writes it.
 */
export const crashFeedback = {
  shake: new CameraShake(),
  kick: new CameraKick(),
  /** The share of the road grip the tires have now (`tireGripAfterCrash`), 1 without a crash. */
  tireGrip: 1,
  /**
   * The speed of the latest crash (m/s): into the obstacle, or the closing speed of a hit on a
   * car; and when it happened (s).
   */
  lastSpeed: 0,
  lastAt: -Infinity,
  crashes: 0,
};
