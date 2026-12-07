import type { SoundSlotId } from '../../assets/manifest.ts';
import type { SplashKind, WaterMode } from '../player/water-state.ts';

/**
 * The sounds of the player's body in the water and of the vehicle's roof, stepped once a frame
 * from public, purely visual state: going into the water, wading deep, swim strokes, climbing
 * out, driving into deep water, and rain on the roof. The feet are the animation's
 * (`footstep-sounds.ts`); the vehicle's engine, tires, gears, brakes, and slides are its physics'
 * (`vehicle-audio.ts`). Pure: the caller reads the state and plays what a step returns. Nothing
 * here reads the chain or a decrypted value.
 */

/** Below this ground speed (m/s) the player stands still. */
export const STAND_SPEED = 0.5;
/** Seconds between two strokes of a swimmer on the move. */
export const STROKE_SECONDS = 1.1;
/** Water this deep over the vehicle's base (m) wets the wheels: the splash as it drives in. */
export const WET_DEPTH = 0.1;
/** Driving in slower than this (m/s) makes no splash. */
export const SPLASH_MIN_SPEED = 2;

export interface BodyInput {
  /** Seconds since the last step. */
  readonly dt: number;
  readonly onFoot: boolean;
  /** The walk's ground speed, m/s. */
  readonly footSpeed: number;
  readonly water: WaterMode;
  /** `playerWater.splashes`: grows by one with each splash the player throws. */
  readonly splashes: number;
  /**
   * `playerWater.splashKind`: what threw the last splash. Going in sounds the entry, a Space
   * stroke the stroke; a jump's splashes are the feet's (`footstep-sounds.ts`). Unset: going in.
   */
  readonly splashKind?: SplashKind;
  /** `playerWater.climbSeconds`: negative unless the player climbs out. */
  readonly climbSeconds: number;
  readonly driving: boolean;
  /** Forward speed of the vehicle, m/s (negative reversing). */
  readonly vehicleSpeed: number;
  /** Meters of water over the vehicle's base, 0 or less on dry ground. */
  readonly vehicleDepth: number;
  readonly raining: boolean;
}

export interface BodyOutput {
  readonly once: readonly SoundSlotId[];
  readonly loops: readonly SoundSlotId[];
}

/** Keeps what the body did between frames. */
export class BodySounds {
  private stroke = 0;
  private splashes: number | undefined;
  private climbing = false;
  private wet = false;

  step(input: BodyInput): BodyOutput {
    const once: SoundSlotId[] = [];
    const loops: SoundSlotId[] = [];
    const dt = Math.max(0, Math.min(0.25, input.dt));

    // Going into the water (the splash counter of the swim) and climbing out.
    const splashed = this.splashes !== undefined && input.splashes > this.splashes;
    this.splashes = input.splashes;
    const kind = input.splashKind ?? 'entry';
    if (splashed && kind === 'entry') once.push('water-entry');
    if (splashed && kind === 'stroke') {
      once.push('swim-stroke');
      // The next stroke of a swimmer on the move comes a whole stroke later.
      this.stroke = 0;
    }
    const climbing = input.climbSeconds >= 0;
    if (climbing && !this.climbing) once.push('water-climb-out');
    this.climbing = climbing;

    if (input.onFoot && !climbing) {
      const moving = input.footSpeed > STAND_SPEED;
      if (input.water === 'swim') {
        this.stroke = moving ? this.stroke + dt : 0;
        if (moving && this.stroke >= STROKE_SECONDS) {
          this.stroke -= STROKE_SECONDS;
          once.push('swim-stroke');
        }
      } else {
        this.stroke = 0;
        // Knee deep and deeper the legs push water; shallower, the feet splash on each step.
        if (moving && (input.water === 'wade' || input.water === 'deep')) loops.push('water-wade');
      }
    } else {
      this.stroke = 0;
    }

    if (input.driving) {
      const speed = Math.abs(input.vehicleSpeed);
      const wet = input.vehicleDepth > WET_DEPTH;
      if (wet && !this.wet && speed > SPLASH_MIN_SPEED) once.push('vehicle-water-splash');
      this.wet = wet;
      // Wading through it, the wheels and the body push the water (bug 151).
      if (wet && speed > STAND_SPEED) loops.push('water-wade');
      if (input.raining) loops.push('rain-cabin');
    } else {
      this.wet = false;
    }
    return { once, loops };
  }
}
