import { Quat, Vec3, type Entity } from 'playcanvas';

/**
 * The pose the last frame was drawn from, so that a camera that takes over the view starts there
 * (ADR 0010, `PerspectiveCamera`).
 *
 * A camera that claims the view is placed by its rig's frame callback, which subscribed when the
 * rig mounted, so it runs after every callback that was already there. In its first frame those
 * earlier callbacks (location and terrain streaming, levels of detail, impostors, the grass, the
 * sky, the shadow focus) read the frame's camera before the rig moves it. A camera created at the
 * origin made them cull the world around Town for that frame, so getting in or out of the vehicle
 * drew one frame with the scenery, the trees, and the sky gone and the characters standing on
 * nothing. The camera on top of the stack at that moment is no better: the rig that hands over
 * has already let go, so it is the overview camera, high above the place the chain names.
 *
 * The host notes the pose of the camera that renders after every frame's callbacks; a new camera
 * starts at it, so the first frame's callbacks see the place the picture shows, and a rig that
 * skips its first frame leaves the view where it was.
 */
export class LastView {
  readonly position = new Vec3();
  readonly rotation = new Quat();

  /** Notes the pose `camera` draws this frame from. */
  note(camera: Entity): void {
    this.position.copy(camera.getPosition());
    this.rotation.copy(camera.getRotation());
  }

  /** Puts `camera` at the noted pose. */
  place(camera: Entity): void {
    camera.setPosition(this.position);
    camera.setRotation(this.rotation);
  }

  /**
   * Notes the pose `camera` draws this frame from when it is a real pose. A camera that a rig put
   * at NaN or infinity (a player or vehicle pose that went bad) would draw nothing at all, so it
   * goes back to the last good pose instead, and the rig that owns it can recover its subject
   * (bug 149). Returns false when the camera was put back.
   */
  keep(camera: Entity): boolean {
    const position = camera.getPosition();
    const rotation = camera.getRotation();
    if (finitePose(position, rotation)) {
      this.position.copy(position);
      this.rotation.copy(rotation);
      return true;
    }
    this.place(camera);
    return false;
  }
}

/** True when every part of a position and a rotation is a finite number. */
export function finitePose(
  position: { readonly x: number; readonly y: number; readonly z: number },
  rotation: { readonly x: number; readonly y: number; readonly z: number; readonly w: number },
): boolean {
  return (
    Number.isFinite(position.x) &&
    Number.isFinite(position.y) &&
    Number.isFinite(position.z) &&
    Number.isFinite(rotation.x) &&
    Number.isFinite(rotation.y) &&
    Number.isFinite(rotation.z) &&
    Number.isFinite(rotation.w)
  );
}
