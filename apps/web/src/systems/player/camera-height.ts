/**
 * The height the on foot camera follows: the player's feet, smoothed. The camera aimed at the
 * drawn feet as they were each frame, and its look point was not eased at all, so every bump the
 * body took showed in the picture at once: on a plank deck whose collider rose and fell a few
 * centimeters along each plank the view shook up and down several times a second (bug 53).
 *
 * The feet height is followed by a critically damped spring: bumps of a few centimeters at a few
 * hertz (planks, a rough trimesh, small stones) barely move the camera, while a real step, a
 * stair, a slope, or a fall is followed without overshoot. The camera never trails the feet by
 * more than `MAX_LAG_METERS`, so a long stair or a drop does not leave the player out of the
 * picture. Integrated in closed form, so a long frame never overshoots either. Pure.
 */

/** The spring's natural frequency, in radians per second: a 0.35 m step settles in about 0.4 s. */
export const CAMERA_HEIGHT_RATE = 10;
/** The camera's height never trails the feet by more than this, in meters. */
export const MAX_LAG_METERS = 0.35;

export class CameraHeight {
  private y = 0;
  private velocity = 0;
  private placed = false;

  /** The smoothed height now (the last value `follow` returned). */
  get value(): number {
    return this.y;
  }

  /** Forgets the motion: the next `follow` starts at its target (the player was put somewhere). */
  reset(): void {
    this.placed = false;
    this.velocity = 0;
  }

  /** Stands at `target` at once, at rest. */
  snap(target: number): number {
    this.y = target;
    this.velocity = 0;
    this.placed = true;
    return target;
  }

  /**
   * The height for this frame, `delta` seconds after the last one, following `target` (the feet
   * height as drawn this frame).
   */
  follow(target: number, delta: number, rate: number = CAMERA_HEIGHT_RATE): number {
    if (!this.placed || !Number.isFinite(this.y)) return this.snap(target);
    if (!(delta > 0)) return this.y;
    // The critically damped spring toward a target held over the frame, in closed form.
    const offset = this.y - target;
    const decay = Math.exp(-rate * delta);
    const drive = this.velocity + rate * offset;
    let next = (offset + drive * delta) * decay;
    this.velocity = (this.velocity - rate * drive * delta) * decay;
    if (Math.abs(next) > MAX_LAG_METERS) {
      // Held at the most it may trail, without a push past the feet when it lets go.
      next = Math.sign(next) * MAX_LAG_METERS;
      this.velocity = 0;
    }
    this.y = target + next;
    return this.y;
  }
}
