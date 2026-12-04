import { ParentContext } from '@playcanvas/react/hooks';
import { Entity } from 'playcanvas';
import {
  createContext,
  forwardRef,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { useEngine } from '../host/engine-context.ts';
import { assignRef, clearRef } from '../host/refs.ts';
import { useRetained } from '../host/retained.ts';
import { quatFromEuler } from '../math/euler.ts';
import { syncedBody } from './body-sync.ts';
import { removeBodySafely, usePhysics, type PhysicsApi } from './physics-context.ts';
import type { Rapier, RapierCollider, RapierColliderDesc, RapierRigidBody } from './rapier.ts';

/** The body types of `@react-three/rapier`'s `RigidBody`. */
export type RigidBodyType = 'dynamic' | 'fixed' | 'kinematicPosition' | 'kinematicVelocity';

/** A collider waiting for, or attached to, the body of the `RigidBody` around it. */
export interface ColliderRecord {
  readonly create: (rapier: Rapier) => RapierColliderDesc | null;
  /** Called with the collider once it exists, and with null when it goes. */
  readonly attached: (collider: RapierCollider | null) => void;
  collider: RapierCollider | null;
}

/**
 * The body a collider joins. Colliders mount before the body around them (React runs a child's
 * layout effects first), so they register here and the body attaches them once it exists, and
 * again if the body is created anew.
 */
export class BodySlot {
  body: RapierRigidBody | null = null;
  private readonly records = new Set<ColliderRecord>();
  private readonly physics: PhysicsApi;

  constructor(physics: PhysicsApi) {
    this.physics = physics;
  }

  /** Adds a collider: at once when the body exists, else when it is created. */
  add(record: ColliderRecord): void {
    this.records.add(record);
    if (this.body !== null) this.attach(record, this.body);
  }

  /** Removes a collider and frees it, when the world still holds it. */
  remove(record: ColliderRecord): void {
    this.records.delete(record);
    detachCollider(this.physics, record);
  }

  /** The body was created: every registered collider joins it. */
  bodyCreated(body: RapierRigidBody): void {
    this.body = body;
    for (const record of this.records) this.attach(record, body);
  }

  /** The body is about to be removed; Rapier removes its colliders with it. */
  bodyRemoved(): void {
    this.body = null;
    for (const record of this.records) {
      record.collider = null;
      record.attached(null);
    }
  }

  private attach(record: ColliderRecord, body: RapierRigidBody): void {
    const description = record.create(this.physics.rapier);
    if (description === null) return;
    record.collider = this.physics.world.createCollider(description, body);
    record.attached(record.collider);
  }
}

/** Frees a collider when the world still knows it. */
export function detachCollider(physics: PhysicsApi, record: ColliderRecord): void {
  const collider = record.collider;
  record.collider = null;
  if (collider === null) return;
  record.attached(null);
  if (!physics.alive()) return;
  try {
    // Rapier returns null for a handle it no longer knows, whatever its types say.
    const known = physics.world.getCollider(collider.handle) as RapierCollider | null;
    if (known !== null) physics.world.removeCollider(collider, false);
  } catch {
    // The world went away between the check and the removal.
  }
}

export const BodySlotContext = createContext<BodySlot | null>(null);

/** The body a collider of this component joins; null outside a `RigidBody`. */
export function useBodySlot(): BodySlot | null {
  return useContext(BodySlotContext);
}

export interface RigidBodyProps {
  readonly type?: RigidBodyType;
  /** The starting position in world space. The physics step moves the body from then on. */
  readonly position?: readonly [number, number, number];
  /** The starting rotation as a quaternion, `{ x, y, z, w }` like three's `Quaternion`. */
  readonly quaternion?: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly w: number;
  };
  /** The starting rotation as three's Euler angles (radians, order XYZ), if no quaternion. */
  readonly rotation?: readonly [number, number, number];
  readonly canSleep?: boolean;
  readonly ccd?: boolean;
  readonly linearDamping?: number;
  readonly angularDamping?: number;
  readonly gravityScale?: number;
  readonly enabledRotations?: readonly [boolean, boolean, boolean];
  /** The entities the body carries: they follow it, drawn between steps. */
  readonly children?: ReactNode;
}

function bodyStatus(rapier: Rapier, type: RigidBodyType) {
  switch (type) {
    case 'dynamic':
      return rapier.RigidBodyDesc.dynamic();
    case 'fixed':
      return rapier.RigidBodyDesc.fixed();
    case 'kinematicPosition':
      return rapier.RigidBodyDesc.kinematicPositionBased();
    case 'kinematicVelocity':
      return rapier.RigidBodyDesc.kinematicVelocityBased();
  }
}

const ROTATION = { x: 0, y: 0, z: 0, w: 1 };

/**
 * A Rapier rigid body with an entity that follows it (`@react-three/rapier`'s `RigidBody` with
 * `colliders={false}`, ADR 0010). Colliders are explicit children (`CuboidCollider` and the
 * others); entities among the children hang under the body's entity, which sits under the scene
 * root and takes the body's world pose after every frame's steps. The ref is the Rapier body,
 * set in the same commit the component mounts in. The starting pose is read once; move the body
 * with its own methods afterwards. The body and its colliders survive a Suspense hide (the
 * entity leaves the scene while hidden) and are removed on unmount.
 */
export const RigidBody = forwardRef<RapierRigidBody | null, RigidBodyProps>(function RigidBody(
  {
    type = 'dynamic',
    position,
    quaternion,
    rotation,
    canSleep,
    ccd,
    linearDamping,
    angularDamping,
    gravityScale,
    enabledRotations,
    children,
  },
  ref,
) {
  const physics = usePhysics();
  const { app } = useEngine();
  const [slot] = useState(() => new BodySlot(physics));
  // A plain entity without components: it is only taken off the scene on unmount, so it
  // survives StrictMode's second mount; the entities under it destroy themselves.
  const [entity] = useState(() => new Entity('rigid-body', app));
  // The forwarded ref may be a new function every render: it must not recreate the body.
  const forwarded = useRef(ref);
  useLayoutEffect(() => {
    forwarded.current = ref;
  });
  // The starting pose and settings of the first render.
  const [initial] = useState(() => ({
    type,
    position,
    quaternion,
    rotation,
    canSleep,
    ccd,
    linearDamping,
    angularDamping,
    gravityScale,
    enabledRotations,
  }));

  useLayoutEffect(() => {
    app.root.addChild(entity);
    return () => {
      app.root.removeChild(entity);
    };
  }, [app, entity]);

  // The body survives Suspense hides and is removed on unmount (`useRetained`, ADR 0010): a hide
  // must not reset a vehicle to where it started.
  const held = useRetained(
    () => {
      const { rapier, world } = physics;
      const description = bodyStatus(rapier, initial.type);
      const [x, y, z] = initial.position ?? [0, 0, 0];
      description.setTranslation(x, y, z);
      if (initial.quaternion !== undefined) {
        const { x: qx, y: qy, z: qz, w: qw } = initial.quaternion;
        description.setRotation({ x: qx, y: qy, z: qz, w: qw });
      } else if (initial.rotation !== undefined) {
        const [ex, ey, ez] = initial.rotation;
        description.setRotation(quatFromEuler({ ...ROTATION }, ex, ey, ez, 'XYZ'));
      }
      if (initial.canSleep !== undefined) description.setCanSleep(initial.canSleep);
      if (initial.ccd !== undefined) description.setCcdEnabled(initial.ccd);
      if (initial.linearDamping !== undefined) description.setLinearDamping(initial.linearDamping);
      if (initial.angularDamping !== undefined) {
        description.setAngularDamping(initial.angularDamping);
      }
      if (initial.gravityScale !== undefined) description.setGravityScale(initial.gravityScale);
      if (initial.enabledRotations !== undefined) {
        const [rx, ry, rz] = initial.enabledRotations;
        description.enabledRotations(rx, ry, rz);
      }
      const body = world.createRigidBody(description);
      const translation = body.translation();
      const turn = body.rotation();
      entity.setPosition(translation.x, translation.y, translation.z);
      entity.setRotation(turn.x, turn.y, turn.z, turn.w);
      const synced = syncedBody(body, entity);
      physics.synced.add(synced);
      slot.bodyCreated(body);
      return { body, synced, target: forwarded.current };
    },
    ({ body, synced, target }) => {
      clearRef(target, body);
      physics.synced.delete(synced);
      if (slot.body === body) slot.bodyRemoved();
      removeBodySafely(physics, body);
    },
    [physics, slot, entity, initial],
    ({ body, target }) => {
      assignRef(target, body);
    },
  );

  // A reveal after a Suspense hide runs every layout effect again, whatever its deps: the ref is
  // set again in that commit, so the layout effects of the components around it see the body.
  useLayoutEffect(() => {
    const current = held.current;
    if (current !== null) assignRef(current.target, current.body);
  }, [held]);

  return (
    <BodySlotContext.Provider value={slot}>
      <ParentContext.Provider value={entity}>{children}</ParentContext.Provider>
    </BodySlotContext.Provider>
  );
});
