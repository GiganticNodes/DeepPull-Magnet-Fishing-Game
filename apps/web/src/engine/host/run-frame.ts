import type { Engine, FrameState } from './engine-context.ts';

/** The frame state the host updates in place (`FrameState`, writable). */
export interface HostFrameState {
  app: FrameState['app'];
  camera: FrameState['camera'];
  elapsed: number;
}

/**
 * One frame of a host's callbacks (ADR 0010): the frame state names the camera that renders now,
 * every `useFrame` callback runs, and the pose the frame is drawn from is noted afterwards, so a
 * camera that takes over the view next starts there (`camera-start.ts`). The host calls it from
 * the application's update event; tests call it directly. A camera a callback left at NaN is put
 * back at the last good pose (`LastView.keep`).
 */
export function runFrame(
  engine: Pick<Engine, 'frames' | 'cameras' | 'view'>,
  state: HostFrameState,
  delta: number,
): void {
  state.camera = engine.cameras.active;
  engine.frames.run(state, delta);
  // A camera at NaN goes back to the last good pose rather than draw a blank frame.
  engine.view.keep(engine.cameras.active);
}
