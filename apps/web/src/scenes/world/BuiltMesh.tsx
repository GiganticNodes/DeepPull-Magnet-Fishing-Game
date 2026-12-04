import { useParent } from '@playcanvas/react/hooks';
import { Entity, MeshInstance, type Material } from 'playcanvas';
import { forwardRef, useLayoutEffect, useRef } from 'react';

import { useEngine } from '../../engine/host/engine-context.ts';
import { assignRef } from '../../engine/host/refs.ts';
import { meshFromData, type MeshData } from './mesh-data.ts';

export interface BuiltMeshProps {
  /** The geometry, kept by the caller (memoized): a new value builds a new mesh. */
  readonly data: MeshData;
  readonly material: Material;
  readonly name?: string;
  /** three's `castShadow`. Off by default, as in three. */
  readonly castShadows?: boolean;
  /** three's `receiveShadow`. Off by default, as in three. */
  readonly receiveShadows?: boolean;
}

/**
 * three's `<mesh geometry material>` for geometry this scene builds itself (roads, channels,
 * shores, the bridge): the mesh is made from plain arrays together with its entity, in a layout
 * effect, and destroyed with it, so StrictMode's second mount builds both again from the same
 * arrays. The ref is the entity.
 */
export const BuiltMesh = forwardRef<Entity | null, BuiltMeshProps>(function BuiltMesh(
  { data, material, name = 'mesh', castShadows = false, receiveShadows = false },
  ref,
) {
  const { app } = useEngine();
  const parent = useParent();
  const forwarded = useRef(ref);
  useLayoutEffect(() => {
    forwarded.current = ref;
  });

  useLayoutEffect(() => {
    const entity = new Entity(name, app);
    entity.addComponent('render', {
      meshInstances: [new MeshInstance(meshFromData(app.graphicsDevice, data), material)],
      castShadows,
      receiveShadows,
    });
    parent.addChild(entity);
    const target = forwarded.current;
    assignRef(target, entity);
    return () => {
      assignRef(target, null);
      parent.removeChild(entity);
      // The mesh instance takes the mesh along: nothing else draws it.
      entity.destroy();
    };
  }, [app, parent, data, material, name, castShadows, receiveShadows]);

  return null;
});
