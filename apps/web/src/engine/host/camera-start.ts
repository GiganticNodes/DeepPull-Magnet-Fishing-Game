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
}
