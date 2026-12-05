/**
 * Where the on foot camera looks while it takes over from the chase camera after getting out
 * (`PlayerRig`). The chase camera's look point eases toward the on foot camera's aim during the
 * exit (`exit-camera.ts`) but still trails it when the on foot camera takes over, and that camera
 * always looks straight at the player: without this its first frame turned the view by about two
 * degrees at once. Here the handed over look point becomes an offset from the aim that eases to
 * nothing at the rate the camera's position eases, so the first frame looks exactly where the
 * chase camera looked and the turn to the player is spread over the frames after it. Pure.
 */

interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface Writable3 {
  x: number;
  y: number;
  z: number;
}

/** Below this length, in meters, the offset is dropped. */
const SETTLED_METERS = 1e-3;

export class HandedLook {
  private x = 0;
  private y = 0;
  private z = 0;

  /** True while the look still leans toward the handed over view. */
  get active(): boolean {
    return this.x !== 0 || this.y !== 0 || this.z !== 0;
  }

  /** Takes over: the camera that hands over looked at `look`; the on foot camera aims at `aim`. */
  take(look: Point3, aim: Point3): void {
    this.x = look.x - aim.x;
    this.y = look.y - aim.y;
    this.z = look.z - aim.z;
  }

  /** Forgets the handed over view: the camera looks straight at its aim. */
  clear(): void {
    this.x = 0;
    this.y = 0;
    this.z = 0;
  }

  /**
   * Moves `aim` (in place) to the point to look at this frame. With `delta` above 0 the offset
   * first eases toward nothing at `rate` (per second, as `damp`); the frame of `take` passes 0,
   * so it looks exactly at the handed over point.
   */
  lookAt(aim: Writable3, rate: number, delta: number): void {
    if (!this.active) return;
    if (delta > 0) {
      const keep = Math.exp(-rate * delta);
      this.x *= keep;
      this.y *= keep;
      this.z *= keep;
      if (Math.hypot(this.x, this.y, this.z) < SETTLED_METERS) {
        this.clear();
        return;
      }
    }
    aim.x += this.x;
    aim.y += this.y;
    aim.z += this.z;
  }
}
