import { useParent } from '@playcanvas/react/hooks';
import { Entity, MeshInstance, type Material } from 'playcanvas';
import { forwardRef, useLayoutEffect, useRef } from 'react';

import { useEngine } from '../../engine/host/engine-context.ts';
import { assignRef } from '../../engine/host/refs.ts';
import { meshOfParts, type MergedParts } from './kit.ts';

export interface PartsMeshProps {
  /** The merged parts to draw (`mergeParts`). */
  readonly parts: MergedParts;
  readonly material: Material;
  readonly name?: string;
  /** three's `castShadow`. Off by default, as in three. */
  readonly castShadows?: boolean;
  /** three's `receiveShadow`. Off by default, as in three. */
  readonly receiveShadows?: boolean;
}

/**
 * Merged kit parts drawn under the parent entity (three's `<mesh geometry={mergeParts(...)}>`).
 * The mesh is built on the device of the host in the same layout effect as its entity and dies
 * with it, so StrictMode's second mount builds a fresh one and nothing outlives the component.
 * The ref is the entity.
 */
export const PartsMesh = forwardRef<Entity | null, PartsMeshProps>(function PartsMesh(
  { parts, material, name = 'parts', castShadows = false, receiveShadows = false },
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
    // The mesh instance holds the only reference: destroying the entity destroys the mesh.
    const instance = new MeshInstance(meshOfParts(app.graphicsDevice, parts), material);
    entity.addComponent('render', { meshInstances: [instance], castShadows, receiveShadows });
    parent.addChild(entity);
    const target = forwarded.current;
    assignRef(target, entity);
    return () => {
      assignRef(target, null);
      entity.destroy();
    };
  }, [app, parent, parts, material, name, castShadows, receiveShadows]);

  return null;
});
