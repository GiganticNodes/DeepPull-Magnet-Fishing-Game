/**
 * The player's ground speed for the gait, the camera, and the drivers around: the distance the
 * body really covered over the last few physics steps, not the length of one step. A step that
 * goes out and comes back the next step (a body held in place by something that flips the step
 * each time) covers nothing, so the figure stands instead of running on the spot; a walk into a
 * wall covers nothing either and the figure stops at it. Pure; presentation only.
 */

/** The window the speed is measured over, in physics steps (0.1 s at 60 steps a second). */
export const SPEED_WINDOW_STEPS = 6;
/** A move farther than this in one step is a placement (getting out, a spawn), not a walk. */
const JUMP_METERS = 1;

/** The ground speed of one body over a short window; allocates once. */
export class GroundSpeed {
  private readonly xs = new Float64Array(SPEED_WINDOW_STEPS);
  private readonly zs = new Float64Array(SPEED_WINDOW_STEPS);
  private readonly dts = new Float64Array(SPEED_WINDOW_STEPS);
  /** Index of the newest sample, and how many samples the window holds. */
  private newest = -1;
  private count = 0;

  /** Forgets the window (the body was put somewhere). */
  reset(): void {
    this.newest = -1;
    this.count = 0;
  }

  /**
   * Notes where the body stands at the start of a physics step of `dt` seconds. A jump farther
   * than a walk ever goes in one step starts the window again.
   */
  note(x: number, z: number, dt: number): void {
    if (this.count > 0) {
      const dx = x - (this.xs[this.newest] ?? 0);
      const dz = z - (this.zs[this.newest] ?? 0);
      if (Math.hypot(dx, dz) > JUMP_METERS) this.reset();
    }
    this.newest = (this.newest + 1) % SPEED_WINDOW_STEPS;
    this.xs[this.newest] = x;
    this.zs[this.newest] = z;
    this.dts[this.newest] = dt;
    this.count = Math.min(this.count + 1, SPEED_WINDOW_STEPS);
  }

  /**
   * The speed in meters per second from the oldest sample of the window to `(x, z)`, where the
   * body goes by the end of this step (the newest sample's step). 0 before any sample.
   */
  speedTo(x: number, z: number): number {
    if (this.count === 0) return 0;
    const oldest = (this.newest - this.count + 1 + SPEED_WINDOW_STEPS) % SPEED_WINDOW_STEPS;
    let seconds = 0;
    for (let index = 0; index < this.count; index += 1) {
      seconds += this.dts[(oldest + index) % SPEED_WINDOW_STEPS] ?? 0;
    }
    if (seconds <= 0) return 0;
    return Math.hypot(x - (this.xs[oldest] ?? 0), z - (this.zs[oldest] ?? 0)) / seconds;
  }
}
