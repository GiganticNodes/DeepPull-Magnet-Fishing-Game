/**
 * The fixed time step of the physics world (ADR 0003, ADR 0010), exactly as `@react-three/rapier`
 * 2.2 stepped it before the migration: the frame time is clamped to [0, 0.5] seconds and added to
 * an accumulator, the world steps by `timeStep` while the accumulator holds a whole step, and the
 * rest of the accumulator, as a share of a step, interpolates the drawn bodies between the state
 * before the last step and the state after it. Pure, so the stepping is tested without Rapier.
 */

/** The longest frame time the physics world takes in one frame, in seconds. */
export const MAX_FRAME_SECONDS = 0.5;

/** The physics step of the world: 60 steps per second, whatever the frame rate. */
export const PHYSICS_STEP_SECONDS = 1 / 60;

export class FixedStepAccumulator {
  private accumulated = 0;
  private readonly step: number;

  constructor(step: number = PHYSICS_STEP_SECONDS) {
    if (!(step > 0)) throw new RangeError(`A physics step must be positive, not ${step}.`);
    this.step = step;
  }

  /** The length of one step in seconds. */
  get timeStep(): number {
    return this.step;
  }

  /** Seconds waiting for the next step, always below one step after `advance`. */
  get accumulator(): number {
    return this.accumulated;
  }

  /**
   * Adds a frame of `delta` seconds and returns how many whole steps to run now. Negative and
   * missing frame times count as 0, longer ones as `MAX_FRAME_SECONDS`.
   */
  advance(delta: number): number {
    const clamped = Number.isFinite(delta) ? Math.min(Math.max(delta, 0), MAX_FRAME_SECONDS) : 0;
    this.accumulated += clamped;
    let steps = 0;
    while (this.accumulated >= this.step) {
      this.accumulated -= this.step;
      steps += 1;
    }
    return steps;
  }

  /**
   * How far the drawn bodies are between the state before the last step (0) and after it (1).
   * Paused worlds and worlds without interpolation draw the stepped state as it is.
   */
  alpha(interpolate = true, paused = false): number {
    return !interpolate || paused ? 1 : this.accumulated / this.step;
  }

  /** Forgets the time waiting for the next step. */
  reset(): void {
    this.accumulated = 0;
  }
}
