import { Entity, PROJECTION_PERSPECTIVE } from 'playcanvas';
import { forwardRef, useImperativeHandle, useLayoutEffect, useState } from 'react';

import { useEngine } from './engine-context.ts';

export interface PerspectiveCameraProps {
  /** Vertical field of view in degrees, as three's `PerspectiveCamera.fov`. */
  readonly fov?: number;
  readonly near?: number;
  readonly far?: number;
  /**
   * Claims the view while mounted (drei's `makeDefault`): this camera renders, and the one that
   * rendered before takes over again when it unmounts.
   */
  readonly makeDefault?: boolean;
}

/**
 * A perspective camera in the world (drei's `PerspectiveCamera`). The ref is the camera's entity,
 * null until the camera mounted: frame callbacks move it with `setPosition` and turn it with
 * `lookAt`, which points its -Z axis at the target, as three's `Camera.lookAt` does. The entity
 * hangs under the scene root, not under the parent entity, because every camera rig of the game
 * places its camera in world space.
 */
export const PerspectiveCamera = forwardRef<Entity | null, PerspectiveCameraProps>(
  function PerspectiveCamera({ fov = 50, near = 0.1, far = 2_000, makeDefault = false }, ref) {
    const engine = useEngine();
    const [entity, setEntity] = useState<Entity | null>(null);
    useImperativeHandle<Entity | null, Entity | null>(ref, () => entity, [entity]);

    useLayoutEffect(() => {
      const { app } = engine;
      const created = new Entity('camera', app);
      created.addComponent('camera', { projection: PROJECTION_PERSPECTIVE, enabled: false });
      engine.styleCamera(created);
      // Where the last frame was drawn from, never the origin (`camera-start.ts`).
      engine.view.place(created);
      app.root.addChild(created);
      setEntity(created);
      return () => {
        setEntity(null);
        created.destroy();
      };
    }, [engine]);

    useLayoutEffect(() => {
      const camera = entity?.camera;
      if (camera === undefined) return;
      camera.fov = fov;
      camera.nearClip = near;
      camera.farClip = far;
    }, [entity, fov, near, far]);

    useLayoutEffect(() => {
      if (!makeDefault || entity === null) return undefined;
      return engine.cameras.claim(entity);
    }, [engine, entity, makeDefault]);

    return null;
  },
);
