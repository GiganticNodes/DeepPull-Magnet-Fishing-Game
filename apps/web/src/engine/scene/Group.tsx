import { ParentContext, useParent } from '@playcanvas/react/hooks';
import { Entity, MeshInstance } from 'playcanvas';
import { forwardRef, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { useEngine } from '../host/engine-context.ts';
import { assignRef, useStableArray } from '../host/refs.ts';
import { setShadowCasting } from './shadow-casting.ts';
import { resolveMaterial, type MaterialSource } from './shared-material.ts';
import { resolveMesh, type MeshSource } from './shared-mesh.ts';
import { applyPosition, applyRotation, applyScale, type TransformProps } from './transform.ts';

function useStableScale(scale: TransformProps['scale']): TransformProps['scale'] {
  const tuple = useStableArray(typeof scale === 'number' ? undefined : scale);
  return typeof scale === 'number' ? scale : tuple;
}

/**
 * Applies three style transform props to a node when their values change, and only then: a
 * frame callback that moves the node is not undone by the next render.
 */
function useTransform(node: Entity | null, props: TransformProps, visible: boolean): void {
  const position = useStableArray(props.position);
  const rotation = useStableArray(props.rotation);
  const scale = useStableScale(props.scale);
  useLayoutEffect(() => {
    if (node !== null) applyPosition(node, position);
  }, [node, position]);
  useLayoutEffect(() => {
    if (node !== null) applyRotation(node, rotation);
  }, [node, rotation]);
  useLayoutEffect(() => {
    if (node !== null) applyScale(node, scale);
  }, [node, scale]);
  useLayoutEffect(() => {
    if (node !== null) node.enabled = visible;
  }, [node, visible]);
}

export interface GroupProps extends TransformProps {
  readonly name?: string;
  /** three's `visible`: false disables the entity and everything under it. */
  readonly visible?: boolean;
  readonly children?: ReactNode;
}

/**
 * three's `<group>`: an entity under the parent entity with three style transform props
 * (radians, Euler order XYZ). Entities and components among the children hang under it. The ref
 * is the entity, set in the commit the group mounts in.
 */
export const Group = forwardRef<Entity | null, GroupProps>(function Group(
  { name = 'group', visible = true, children, ...transform },
  ref,
) {
  const { app } = useEngine();
  const parent = useParent();
  // A plain entity without components: only taken off the parent on unmount, so it survives
  // StrictMode's second mount; the entities under it clean up themselves.
  const [entity] = useState(() => new Entity(name, app));
  const forwarded = useRef(ref);
  useLayoutEffect(() => {
    forwarded.current = ref;
  });

  useLayoutEffect(() => {
    parent.addChild(entity);
    const target = forwarded.current;
    assignRef(target, entity);
    return () => {
      assignRef(target, null);
      parent.removeChild(entity);
    };
  }, [parent, entity]);

  useLayoutEffect(() => {
    entity.name = name;
  }, [entity, name]);

  useTransform(entity, transform, visible);

  return <ParentContext.Provider value={entity}>{children}</ParentContext.Provider>;
});

export interface MeshEntityProps extends TransformProps {
  /**
   * A mesh, a `SharedMesh`, or plain arrays (`MeshArrays`) that become a mesh of this entity's
   * own, destroyed with it: keep such arrays memoized, since new arrays build a new mesh.
   */
  readonly mesh: MeshSource;
  /** A material or a `SharedMaterial`, resolved on the device of the host. */
  readonly material: MaterialSource;
  readonly name?: string;
  readonly visible?: boolean;
  /** three's `castShadow`. Off by default, as in three. */
  readonly castShadows?: boolean;
  /** three's `receiveShadow`. Off by default, as in three. */
  readonly receiveShadows?: boolean;
}

/**
 * three's `<mesh geometry material>`: an entity with a render component that draws one mesh with
 * one material, under the parent entity. The mesh may be geometry the scene built itself as
 * arrays (roads, channels, shores, kit parts): it is built with the entity, in a layout effect,
 * and destroyed with it, so StrictMode's second mount builds both again from the same arrays.
 * Shadows are off unless asked for, as in three (a PlayCanvas render component casts and
 * receives by default). The ref is the entity.
 */
export const MeshEntity = forwardRef<Entity | null, MeshEntityProps>(function MeshEntity(
  {
    mesh,
    material,
    name = 'mesh',
    visible = true,
    castShadows = false,
    receiveShadows = false,
    ...transform
  },
  ref,
) {
  const { app } = useEngine();
  const parent = useParent();
  const [entity, setEntity] = useState<Entity | null>(null);
  const forwarded = useRef(ref);
  useLayoutEffect(() => {
    forwarded.current = ref;
  });

  useLayoutEffect(() => {
    const created = new Entity(name, app);
    const device = app.graphicsDevice;
    const instance = new MeshInstance(resolveMesh(mesh, device), resolveMaterial(material, device));
    created.addComponent('render', {
      meshInstances: [instance],
      castShadows,
      receiveShadows,
    });
    parent.addChild(created);
    setEntity(created);
    const target = forwarded.current;
    assignRef(target, created);
    return () => {
      assignRef(target, null);
      setEntity(null);
      parent.removeChild(created);
      created.destroy();
    };
    // Shadows and the name are updated below without a new entity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, parent, mesh, material]);

  useLayoutEffect(() => {
    const render = entity?.render;
    if (render === undefined) return;
    setShadowCasting(render, castShadows);
    render.receiveShadows = receiveShadows;
  }, [entity, castShadows, receiveShadows]);

  useLayoutEffect(() => {
    if (entity !== null) entity.name = name;
  }, [entity, name]);

  useTransform(entity, transform, visible);
  return null;
});
