import { forwardRef, useLayoutEffect, useMemo, useRef, type ForwardedRef } from 'react';

import { assignRef, clearRef, useStableArray } from '../host/refs.ts';
import { useRetained } from '../host/retained.ts';
import { quatFromEuler } from '../math/euler.ts';
import { usePhysics } from './physics-context.ts';
import type { Rapier, RapierCollider, RapierColliderDesc, RapierVector } from './rapier.ts';
import { detachCollider, useBodySlot, type ColliderRecord } from './RigidBody.tsx';

/** Mass properties as `@react-three/rapier` took them. */
export interface MassProperties {
  readonly mass: number;
  readonly centerOfMass: RapierVector;
  readonly principalAngularInertia: RapierVector;
  readonly angularInertiaLocalFrame: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly w: number;
  };
}

/** What every collider takes besides its shape (the options of `@react-three/rapier`). */
export interface ColliderOptions {
  /** Offset from the body, or the world position of a collider without a body. */
  readonly position?: readonly [number, number, number];
  /** Rotation as three's Euler angles (radians, order XYZ). */
  readonly rotation?: readonly [number, number, number];
  readonly quaternion?: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly w: number;
  };
  readonly friction?: number;
  readonly restitution?: number;
  readonly sensor?: boolean;
  /** Exclusive with `mass` and `massProperties`, as in Rapier. */
  readonly density?: number;
  readonly mass?: number;
  readonly massProperties?: MassProperties;
  /** Rapier interaction groups: memberships in the high 16 bits, filter in the low 16. */
  readonly collisionGroups?: number;
  readonly solverGroups?: number;
}

const ROTATION = { x: 0, y: 0, z: 0, w: 1 };

/** Applies the options to a description; returns it. */
export function describeCollider(
  description: RapierColliderDesc,
  options: ColliderOptions,
): RapierColliderDesc {
  if (options.position !== undefined) {
    const [x, y, z] = options.position;
    description.setTranslation(x, y, z);
  }
  if (options.quaternion !== undefined) {
    const { x, y, z, w } = options.quaternion;
    description.setRotation({ x, y, z, w });
  } else if (options.rotation !== undefined) {
    const [x, y, z] = options.rotation;
    description.setRotation(quatFromEuler({ ...ROTATION }, x, y, z, 'XYZ'));
  }
  if (options.friction !== undefined) description.setFriction(options.friction);
  if (options.restitution !== undefined) description.setRestitution(options.restitution);
  if (options.sensor !== undefined) description.setSensor(options.sensor);
  if (options.massProperties !== undefined) {
    const { mass, centerOfMass, principalAngularInertia, angularInertiaLocalFrame } =
      options.massProperties;
    description.setMassProperties(mass, centerOfMass, principalAngularInertia, {
      ...angularInertiaLocalFrame,
    });
  } else if (options.mass !== undefined) {
    description.setMass(options.mass);
  } else if (options.density !== undefined) {
    description.setDensity(options.density);
  }
  if (options.collisionGroups !== undefined)
    description.setCollisionGroups(options.collisionGroups);
  if (options.solverGroups !== undefined) description.setSolverGroups(options.solverGroups);
  return description;
}

/**
 * Mounts one collider: on the body of the `RigidBody` around it, or fixed in the world without
 * one. The collider is created anew when its shape or options change (by value for numbers and
 * tuples, by identity for typed arrays), and freed on unmount.
 */
function useCollider(
  shape: (rapier: Rapier) => RapierColliderDesc | null,
  shapeKey: readonly unknown[],
  options: ColliderOptions,
  ref: ForwardedRef<RapierCollider | null>,
): void {
  const physics = usePhysics();
  const slot = useBodySlot();
  const forwarded = useRef(ref);
  useLayoutEffect(() => {
    forwarded.current = ref;
  });
  const key = useStableArray(shapeKey);
  const position = useStableArray(options.position);
  const rotation = useStableArray(options.rotation);
  const { quaternion, friction, restitution, sensor, density, mass, massProperties } = options;
  const { collisionGroups, solverGroups } = options;
  const stable = useMemo<ColliderOptions>(
    () => ({
      ...(position === undefined ? {} : { position }),
      ...(rotation === undefined ? {} : { rotation }),
      ...(quaternion === undefined ? {} : { quaternion }),
      ...(friction === undefined ? {} : { friction }),
      ...(restitution === undefined ? {} : { restitution }),
      ...(sensor === undefined ? {} : { sensor }),
      ...(density === undefined ? {} : { density }),
      ...(mass === undefined ? {} : { mass }),
      ...(massProperties === undefined ? {} : { massProperties }),
      ...(collisionGroups === undefined ? {} : { collisionGroups }),
      ...(solverGroups === undefined ? {} : { solverGroups }),
    }),
    [
      position,
      rotation,
      quaternion,
      friction,
      restitution,
      sensor,
      density,
      mass,
      massProperties,
      collisionGroups,
      solverGroups,
    ],
  );
  // The shape function closes over its arguments; `key` says when they changed.
  const latestShape = useRef(shape);
  useLayoutEffect(() => {
    latestShape.current = shape;
  });

  // Kept through Suspense hides, freed on unmount or when the shape or options change
  // (`useRetained`, ADR 0010).
  useRetained(
    () => {
      const target = forwarded.current;
      // The collider this record handed out last: a late release clears only that one.
      let handed: RapierCollider | null = null;
      const record: ColliderRecord = {
        create: (rapier) => {
          const description = latestShape.current(rapier);
          return description === null ? null : describeCollider(description, stable);
        },
        attached: (collider) => {
          if (collider !== null) assignRef(target, collider);
          else if (handed !== null) clearRef(target, handed);
          handed = collider;
        },
        collider: null,
      };
      if (slot !== null) {
        slot.add(record);
        return record;
      }
      const description = record.create(physics.rapier);
      if (description !== null) {
        record.collider = physics.world.createCollider(description);
        record.attached(record.collider);
      }
      return record;
    },
    (record) => {
      if (slot !== null) slot.remove(record);
      else detachCollider(physics, record);
    },
    [physics, slot, key, stable],
  );
}

type ColliderProps<Args> = ColliderOptions & { readonly args: Args };

/** A box: `args` are the half extents `[hx, hy, hz]`. */
export const CuboidCollider = forwardRef<
  RapierCollider | null,
  ColliderProps<readonly [number, number, number]>
>(function CuboidCollider({ args, ...options }, ref) {
  const [hx, hy, hz] = args;
  useCollider((rapier) => rapier.ColliderDesc.cuboid(hx, hy, hz), args, options, ref);
  return null;
});

/** A capsule along Y: `args` are `[halfHeight, radius]`, as Rapier and drei take them. */
export const CapsuleCollider = forwardRef<
  RapierCollider | null,
  ColliderProps<readonly [number, number]>
>(function CapsuleCollider({ args, ...options }, ref) {
  const [halfHeight, radius] = args;
  useCollider((rapier) => rapier.ColliderDesc.capsule(halfHeight, radius), args, options, ref);
  return null;
});

/** A sphere: `args` are `[radius]`. */
export const BallCollider = forwardRef<RapierCollider | null, ColliderProps<readonly [number]>>(
  function BallCollider({ args, ...options }, ref) {
    const [radius] = args;
    useCollider((rapier) => rapier.ColliderDesc.ball(radius), args, options, ref);
    return null;
  },
);

/** A cylinder along Y: `args` are `[halfHeight, radius]`. */
export const CylinderCollider = forwardRef<
  RapierCollider | null,
  ColliderProps<readonly [number, number]>
>(function CylinderCollider({ args, ...options }, ref) {
  const [halfHeight, radius] = args;
  useCollider((rapier) => rapier.ColliderDesc.cylinder(halfHeight, radius), args, options, ref);
  return null;
});

/**
 * A heightfield: `args` are Rapier's `[nrows, ncols, heights, scale]`, the heights column major
 * with `(nrows + 1) * (ncols + 1)` values, centered on the collider's position.
 */
export const HeightfieldCollider = forwardRef<
  RapierCollider | null,
  ColliderProps<readonly [number, number, Float32Array, RapierVector]>
>(function HeightfieldCollider({ args, ...options }, ref) {
  const [rows, columns, heights, scale] = args;
  useCollider(
    (rapier) => rapier.ColliderDesc.heightfield(rows, columns, heights, scale),
    args,
    options,
    ref,
  );
  return null;
});

/** A triangle mesh: `args` are `[vertices, indices]` (xyz floats, three indices a triangle). */
export const TrimeshCollider = forwardRef<
  RapierCollider | null,
  ColliderProps<readonly [Float32Array, Uint32Array]>
>(function TrimeshCollider({ args, ...options }, ref) {
  const [vertices, indices] = args;
  useCollider((rapier) => rapier.ColliderDesc.trimesh(vertices, indices), args, options, ref);
  return null;
});

/** The convex hull of points: `args` are `[points]` (xyz floats). Nothing for degenerate points. */
export const ConvexHullCollider = forwardRef<
  RapierCollider | null,
  ColliderProps<readonly [Float32Array]>
>(function ConvexHullCollider({ args, ...options }, ref) {
  const [points] = args;
  useCollider((rapier) => rapier.ColliderDesc.convexHull(points), args, options, ref);
  return null;
});

/**
 * Rapier interaction groups from membership and filter group numbers 0 to 15, as
 * `@react-three/rapier`'s `interactionGroups`.
 */
export function interactionGroups(
  memberships: number | readonly number[],
  filters?: number | readonly number[],
): number {
  const mask = (groups: number | readonly number[]): number =>
    (typeof groups === 'number' ? [groups] : groups).reduce(
      (bits, group) => bits | (1 << group),
      0,
    );
  const filterBits = filters === undefined ? 0xffff : mask(filters);
  return ((mask(memberships) << 16) | filterBits) >>> 0;
}
