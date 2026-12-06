import type { SoundSlotId } from '../../assets/manifest.ts';
import {
  AIRTIME_SECONDS,
  BOTTOM_OUT_MARGIN,
  BUMP_SPRING_SPEED,
  bumpLevel,
  landingLevel,
  type EngineKind,
} from './vehicle-sound-model.ts';

/**
 * The moments of the player's vehicle that make a one-shot (audio v2, section B vehicle): a
 * spring hit hard (a bump, or bottoming out), touching down after the wheels left the ground,
 * the revs flaring on a launch, the pops of a lift off at high revs, the low squeal of the brake
 * just before a stop, a gear change up, a hard stop, a puddle, the headlamps switching. Each is
 * read from what the physics did since the last frame, never from a key press. Pure: the caller
 * plays what a step returns.
 */

/** One sound to play now, with its level. */
export interface VehicleShot {
  readonly id: SoundSlotId;
  readonly gain: number;
}

export interface VehicleFrame {
  /** Seconds since the last frame. */
  readonly dt: number;
  /**
   * True when a physics step arrived since the last frame (default true). The physics runs at
   * 60 steps a second while frames come faster or slower: the springs and the speed change only
   * on a step, so what is measured as a rate of change is read over the time between steps.
   */
  readonly fresh?: boolean;
  readonly kind: EngineKind;
  /** True while the engine runs (the player sits at the wheel and started it). */
  readonly running: boolean;
  /** Speed over the ground, m/s, signed along the nose. */
  readonly speed: number;
  /** The engine's revs, 0 to 1 (`engineRevs`), eased. */
  readonly revs: number;
  readonly throttle: number;
  /** The brake pressure, 0 to 1. */
  readonly brake: number;
  /** The gear shown: `R`, `1` to `6`, or empty. */
  readonly gear: string;
  /** Per wheel: on the ground (1) and the spring's length, m. */
  readonly wheels: number;
  readonly contact: ArrayLike<number>;
  readonly spring: ArrayLike<number>;
  readonly restLength: number;
  readonly travel: number;
  /** Meters of water over the vehicle's base (0 or less on dry ground). */
  readonly waterDepth: number;
  /** True while wet weather left the road wet enough for puddles. */
  readonly wetRoad: boolean;
  /** True while the headlamps are on (`vehicle-lights.ts`). */
  readonly headlamps: boolean;
}

/** A hard stop: slowing faster than this (m/s²) above `HARD_STOP_SPEED`. */
export const HARD_STOP_DECELERATION = 6;
export const HARD_STOP_SPEED = 6;
/** The revs climbing faster than this (share a second) on a launch: the flare. */
export const REV_UP_RATE = 1.1;
/** A lift off from at least this throttle at these revs pops. */
export const POP_THROTTLE = 0.7;
export const POP_REVS = 0.62;
/** The brake squeals low just before a stop: under this speed (m/s), braking from above it. */
export const SQUEAL_SPEED = 2.5;
export const SQUEAL_FROM_SPEED = 4.5;
/** Water shallower than this over the base splashes as a puddle (deeper is a wade). */
export const PUDDLE_DEPTH = 0.1;
/** Meters between puddles on a wet road, at least and at most. */
export const PUDDLE_GAP_METERS: readonly [number, number] = [35, 90];
/** Seconds a wheel's bump sound needs before the next. */
export const BUMP_GAP_SECONDS = 0.18;

function gearNumber(gear: string): number | undefined {
  const value = Number(gear);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

export class VehicleEvents {
  /** The mean speed of the springs (m/s), eased: the rattle's input. */
  springSpeed = 0;

  private readonly lastSpring = new Float32Array(8);
  private haveSprings = false;
  private lastMean = 0;
  private airtime = 0;
  private bumpWait = 0;
  private lastRevs = 0;
  private liftWindow = 0;
  private lastSpeed: number | undefined;
  /** Seconds since the last physics step the springs and the speed were read on. */
  private sinceStep = 0;
  private brakingFrom = 0;
  private gear = '';
  private wet = false;
  private puddleIn: number;
  private headlamps: boolean | undefined;
  private readonly random: () => number;

  constructor(random: () => number) {
    this.random = random;
    this.puddleIn = this.puddleGap();
  }

  /** Forgets the drive: the next frame starts afresh (the player got out). */
  reset(): void {
    this.haveSprings = false;
    this.airtime = 0;
    this.lastSpeed = undefined;
    this.brakingFrom = 0;
    this.gear = '';
    this.wet = false;
    this.headlamps = undefined;
    this.springSpeed = 0;
    this.liftWindow = 0;
    this.sinceStep = 0;
  }

  step(frame: VehicleFrame, out: VehicleShot[]): VehicleShot[] {
    out.length = 0;
    const dt = Math.max(0, Math.min(0.1, frame.dt));
    if (dt <= 0) return out;
    const speed = Math.abs(frame.speed);
    const fresh = frame.fresh ?? true;
    this.sinceStep = Math.min(0.25, this.sinceStep + dt);
    // The rates of change are read over the time since the last physics step.
    const stepDt = this.sinceStep;
    if (fresh) this.sinceStep = 0;
    this.springs(frame, dt, fresh ? stepDt : 0, out);

    if (frame.running) {
      // The flare of a launch: the revs climb fast at full throttle from low speed.
      const revRate = (frame.revs - this.lastRevs) / dt;
      if (revRate > REV_UP_RATE && frame.throttle > 0.85 && speed < 3) {
        out.push({ id: 'engine-rev-up', gain: 0.7 });
      }
      // A lift off at high revs: the throttle snaps shut and the exhaust pops.
      if (frame.throttle >= POP_THROTTLE) this.liftWindow = 0.3;
      else this.liftWindow = Math.max(0, this.liftWindow - dt);
      if (
        this.liftWindow > 0 &&
        frame.throttle < 0.05 &&
        frame.revs >= POP_REVS &&
        (frame.kind === 'car' || frame.kind === 'pickup')
      ) {
        this.liftWindow = 0;
        out.push({ id: 'engine-decel-pops', gain: 0.55 });
      }
      // A gear change up.
      const up = gearNumber(frame.gear);
      const before = gearNumber(this.gear);
      if (up !== undefined && before !== undefined && up > before) {
        out.push({ id: 'gear-shift', gain: 0.6 });
      }
    }
    this.gear = frame.gear;
    this.lastRevs = frame.revs;

    // A hard stop, and the low squeal of the brake just before standing still.
    if (!fresh) return this.surroundings(frame, out);
    if (this.lastSpeed !== undefined) {
      const slowing = (this.lastSpeed - speed) / stepDt;
      if (
        this.lastSpeed > HARD_STOP_SPEED &&
        slowing > HARD_STOP_DECELERATION &&
        frame.brake > 0.5
      ) {
        out.push({ id: 'brakes', gain: 0.6 });
      }
      if (frame.brake > 0.15) this.brakingFrom = Math.max(this.brakingFrom, this.lastSpeed);
      else this.brakingFrom = 0;
      if (
        this.brakingFrom >= SQUEAL_FROM_SPEED &&
        this.lastSpeed >= SQUEAL_SPEED &&
        speed < SQUEAL_SPEED &&
        speed > 0.2
      ) {
        out.push({ id: 'brake-squeal-low', gain: 0.5 });
        this.brakingFrom = 0;
      }
    }
    this.lastSpeed = speed;
    return this.surroundings(frame, out);
  }

  /** The water under the wheels and the headlamps, read every frame. */
  private surroundings(frame: VehicleFrame, out: VehicleShot[]): VehicleShot[] {
    const speed = Math.abs(frame.speed);
    const dt = Math.max(0, Math.min(0.1, frame.dt));

    // Water under the wheels: a puddle splash as the wheels meet shallow water.
    const wet = frame.waterDepth > 0;
    if (wet && !this.wet && speed > 2 && frame.waterDepth <= PUDDLE_DEPTH) {
      out.push({ id: 'puddle-splash', gain: Math.min(1, 0.4 + speed / 20) });
    }
    this.wet = wet;
    // A wet road holds puddles here and there.
    if (frame.wetRoad && speed > 5) {
      this.puddleIn -= speed * dt;
      if (this.puddleIn <= 0) {
        this.puddleIn = this.puddleGap();
        out.push({ id: 'puddle-splash', gain: Math.min(0.7, 0.25 + speed / 40) });
      }
    }

    // The headlamps switching, heard from the cabin.
    if (frame.running && this.headlamps !== undefined && this.headlamps !== frame.headlamps) {
      out.push({ id: 'headlight-switch', gain: 0.5 });
    }
    this.headlamps = frame.running ? frame.headlamps : undefined;
    return out;
  }

  private puddleGap(): number {
    const [low, high] = PUDDLE_GAP_METERS;
    return low + (high - low) * this.random();
  }

  /**
   * The springs: bumps, bottoming out, landings, and the rattle's input. `stepDt` is the time
   * since the last physics step when one arrived this frame, else 0 (nothing moved).
   */
  private springs(frame: VehicleFrame, dt: number, stepDt: number, out: VehicleShot[]): void {
    this.bumpWait = Math.max(0, this.bumpWait - dt);
    if (stepDt <= 0) {
      // No new step: the springs stand as they were; the rattle's input eases on.
      this.springSpeed += (this.lastMean - this.springSpeed) * Math.min(1, dt * 6);
      return;
    }
    dt = stepDt;
    const wheels = Math.min(frame.wheels, this.lastSpring.length);
    let anyContact = false;
    let hardest = 0;
    let bottomed = false;
    let total = 0;
    for (let index = 0; index < wheels; index += 1) {
      const length = frame.spring[index] ?? frame.restLength;
      const before = this.lastSpring[index] ?? length;
      this.lastSpring[index] = length;
      if (frame.contact[index] === 1) anyContact = true;
      if (!this.haveSprings) continue;
      const compressing = (before - length) / dt;
      total += Math.abs(compressing);
      if (frame.contact[index] !== 1) continue;
      hardest = Math.max(hardest, compressing);
      const floor = frame.restLength - frame.travel + BOTTOM_OUT_MARGIN;
      if (length <= floor && compressing > 0.8) bottomed = true;
    }
    const mean = wheels > 0 ? total / wheels : 0;
    this.lastMean = Math.min(3, mean);
    this.springSpeed += (Math.min(3, mean) - this.springSpeed) * Math.min(1, dt * 6);
    const firstFrame = !this.haveSprings;
    this.haveSprings = wheels > 0;
    if (firstFrame) return;

    if (!anyContact) {
      this.airtime += dt;
      return;
    }
    if (this.airtime >= AIRTIME_SECONDS) {
      out.push({ id: 'suspension-land', gain: landingLevel(this.airtime) });
      this.bumpWait = BUMP_GAP_SECONDS;
    } else if (bottomed && this.bumpWait <= 0) {
      out.push({ id: 'bottom-out', gain: 0.7 });
      this.bumpWait = BUMP_GAP_SECONDS;
    } else if (hardest > BUMP_SPRING_SPEED && this.bumpWait <= 0) {
      out.push({ id: 'suspension-bump', gain: bumpLevel(hardest) });
      this.bumpWait = BUMP_GAP_SECONDS;
    }
    this.airtime = 0;
  }
}
