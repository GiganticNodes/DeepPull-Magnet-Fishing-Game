import type { SoundSlotId } from '../../assets/manifest.ts';
import { skidLevel, skidSlot, type TireSurface } from './vehicle-sound-model.ts';

/**
 * The brakes and the grip of the player's vehicle, heard as the physics does them (presentation
 * only, pure): the pads rubbing under brake pressure, the tires scrubbing and then squealing as
 * they use more of their grip, the quick chirp of an emergency stop at the limit, the gravel or
 * the mud thrown up as a tire breaks away, the handbrake lever (Space at the wheel), the body
 * settling back on its springs once a braked stop is complete, and the clunk of the gearbox
 * taking up reverse. Every sound comes from what the vehicle does (brake pressure built by
 * `drive-intent.ts`, the grip each wheel uses, the speed and the gear), never from a key press
 * alone: a brake key at a standstill rubs no pads.
 *
 * The caller steps it once a frame. The physics runs at its own rate (60 steps a second while
 * frames come at 30 to 200), so `fresh` says when a new step arrived; the moments that measure a
 * change (the stop, the gear) read it over the time since the last step, not the last frame.
 */

export interface BrakeFrame {
  /** Seconds since the last frame. */
  readonly dt: number;
  /** True when a physics step arrived since the last frame. */
  readonly fresh: boolean;
  /** True while the player is at the wheel and the physics runs. */
  readonly atWheel: boolean;
  /** True while the engine runs. */
  readonly running: boolean;
  /** Speed over the ground, m/s, signed along the nose. */
  readonly speed: number;
  /** The foot brake's pressure, 0 to 1 (`drive-intent.ts`). */
  readonly pressure: number;
  /** True while the brakes are held on with the handbrake (Space at the wheel). */
  readonly handbrake: boolean;
  /** The largest share of its grip a wheel in contact uses (past 1 it slides). */
  readonly grip: number;
  /** Wheels on the ground. */
  readonly inContact: number;
  /** The ground most wheels stand on. */
  readonly surface: TireSurface;
  /** The gear shown: `R`, `1` to `6`, or empty. */
  readonly gear: string;
}

/** The continuous sounds of the brakes and the grip, levels 0 to 1 and pitches. */
export interface BrakeLoops {
  pad: number;
  padRate: number;
  /** The scrub, squeal, or slide of the tires on `slideId`. */
  slide: number;
  slideRate: number;
  slideId: SoundSlotId;
  abs: number;
}

export function createBrakeLoops(): BrakeLoops {
  return { pad: 0, padRate: 1, slide: 0, slideRate: 1, slideId: 'tire-squeal-loop', abs: 0 };
}

/** One sound to play now. */
export interface BrakeShot {
  readonly id: SoundSlotId;
  readonly gain: number;
  readonly delay: number;
}

/** The pads' loudest rub, at full pressure at low speed. */
export const PAD_LEVEL = 0.55;
/** The pads are heard from this speed (m/s) and are fully there from `PAD_FULL_SPEED`. */
export const PAD_FROM_SPEED = 0.3;
export const PAD_FULL_SPEED = 2.5;
/** The rub fades under the tire and wind noise as the speed climbs (by half at this speed). */
export const PAD_FADE_SPEED = 22;
/** An emergency stop: this much of the grip used with the brakes fully on. */
export const ABS_GRIP = 0.6;
export const ABS_PRESSURE = 0.9;
/** The ABS chirps only above this speed (m/s); the wheels no longer lock below it. */
export const ABS_FROM_SPEED = 3;
export const ABS_LEVEL = 0.5;
/** A braked stop from at least this speed (m/s) rocks the body back on its springs. */
export const SETTLE_FROM_SPEED = 3;
/** Standing still: slower than this, m/s. */
export const SETTLE_STOP_SPEED = 0.3;
/** Seconds after the stop when the body rocks back (the nose dive unwinds). */
export const SETTLE_DELAY = 0.12;
/** A tire breaking away on loose ground throws gravel or mud from this slide level. */
export const BURST_SLIDE = 0.35;
/** Seconds between two bursts of gravel or mud. */
export const BURST_GAP_SECONDS = 1.4;

function smoothstep(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** The brake pressure the audio hears: the foot brake, or full with the handbrake. */
export function brakePressure(pressure: number, handbrake: boolean): number {
  return handbrake ? 1 : Math.min(1, Math.max(0, pressure));
}

/** The pads' rub at `pressure` and `speed` m/s: clear at low speed, under the road at speed. */
export function padLevel(pressure: number, speed: number): number {
  const moving = Math.abs(speed);
  const start = smoothstep(PAD_FROM_SPEED, PAD_FULL_SPEED, moving);
  const fade = 1 - 0.5 * smoothstep(PAD_FULL_SPEED * 2, PAD_FADE_SPEED, moving);
  return PAD_LEVEL * Math.min(1, Math.max(0, pressure)) * start * fade;
}

/** The pads' pitch: the disc turns faster. */
export function padRate(speed: number): number {
  return 0.85 + 0.3 * Math.min(1, Math.abs(speed) / 15);
}

/** The ABS chirp of an emergency stop: the brakes on hard at the tires' limit, at speed. */
export function absLevel(pressure: number, grip: number, speed: number): number {
  if (pressure < ABS_PRESSURE || grip < ABS_GRIP) return 0;
  return ABS_LEVEL * smoothstep(ABS_FROM_SPEED, ABS_FROM_SPEED + 4, Math.abs(speed));
}

/** The settle of the body after a braked stop from `from` m/s. */
export function settleGain(from: number): number {
  return 0.35 + 0.45 * smoothstep(SETTLE_FROM_SPEED, 14, from);
}

/** A loose-ground burst for a surface, or none on asphalt. */
function burstSlot(surface: TireSurface): SoundSlotId | undefined {
  if (surface === 'gravel') return 'gravel-spray';
  if (surface === 'mud') return 'mud-squelch';
  return undefined;
}

export class BrakeSounds {
  private handbrake = false;
  private gear = '';
  private stopFrom = 0;
  private burstWait = 0;
  private lastSlide = 0;

  /** Forgets the drive (the player got out). */
  reset(): void {
    this.handbrake = false;
    this.gear = '';
    this.stopFrom = 0;
    this.burstWait = 0;
    this.lastSlide = 0;
  }

  /** One frame: writes the loops into `loops` and the sounds to start into `out`. */
  step(frame: BrakeFrame, loops: BrakeLoops, out: BrakeShot[]): BrakeShot[] {
    out.length = 0;
    loops.pad = 0;
    loops.slide = 0;
    loops.abs = 0;
    loops.padRate = 1;
    loops.slideRate = 1;
    loops.slideId = skidSlot(frame.surface);
    if (!frame.atWheel) {
      this.reset();
      return out;
    }
    const dt = Math.max(0, Math.min(0.1, frame.dt));
    const moving = Math.abs(frame.speed);
    const pressure = brakePressure(frame.pressure, frame.handbrake);
    const grounded = frame.inContact > 0;

    // The continuous sounds.
    if (grounded) {
      loops.pad = padLevel(pressure, moving);
      loops.padRate = padRate(moving);
      loops.slide = skidLevel(frame.grip, pressure, moving);
      loops.slideRate = 0.95 + 0.1 * Math.min(1, moving / 20);
      loops.abs = absLevel(pressure, frame.grip, moving);
    }

    // The lever of the handbrake.
    if (frame.handbrake !== this.handbrake) {
      out.push(
        frame.handbrake
          ? { id: 'handbrake', gain: 0.7, delay: 0 }
          : { id: 'handbrake-release', gain: 0.55, delay: 0 },
      );
      this.handbrake = frame.handbrake;
    }

    // Gravel or mud thrown up as a tire breaks away.
    this.burstWait = Math.max(0, this.burstWait - dt);
    const burst = burstSlot(frame.surface);
    if (
      burst !== undefined &&
      loops.slide >= BURST_SLIDE &&
      this.lastSlide < BURST_SLIDE &&
      this.burstWait <= 0
    ) {
      out.push({ id: burst, gain: Math.min(0.9, 0.4 + loops.slide * 0.5), delay: 0 });
      this.burstWait = BURST_GAP_SECONDS;
    }
    this.lastSlide = loops.slide;

    // A braked stop, and the body settling back on its springs once it stands.
    if (frame.fresh) {
      if (pressure > 0.15 && moving > SETTLE_STOP_SPEED) {
        this.stopFrom = Math.max(this.stopFrom, moving);
      } else if (pressure <= 0.15) {
        this.stopFrom = 0;
      }
      if (moving <= SETTLE_STOP_SPEED && this.stopFrom >= SETTLE_FROM_SPEED && grounded) {
        out.push({
          id: 'vehicle-settle-creak',
          gain: settleGain(this.stopFrom),
          delay: SETTLE_DELAY,
        });
        this.stopFrom = 0;
      }
    }

    // The gearbox taking up reverse, or drive again.
    const reverse = frame.gear === 'R';
    const before = this.gear;
    if (frame.running && before !== '' && frame.gear !== '' && reverse !== (before === 'R')) {
      out.push({ id: 'reverse-engage-clunk', gain: reverse ? 0.6 : 0.45, delay: 0 });
    }
    this.gear = frame.gear;
    return out;
  }
}
