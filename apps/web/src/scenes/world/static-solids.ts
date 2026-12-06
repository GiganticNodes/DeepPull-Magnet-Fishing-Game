import { useLayoutEffect } from 'react';

import { usePhysics, type PhysicsApi } from '../../engine/physics/physics-context.ts';
import { tagCollider, untagCollider } from '../../systems/audio/impact-material.ts';
import { solidCenter, type WorldSolid } from '../../systems/collision/solid-placement.ts';
import { ReachGate, keepSolid } from '../../systems/collision/solid-reach.ts';
import { currentFocuses } from './scatter-solids.ts';
import { SolidSet, createSolidCollider, removeColliderSafely } from './solid-colliders.ts';

/** A solid prop at a fixed place, with the collision groups of its size. */
export interface PlacedSolid {
  readonly key: string;
  readonly solid: WorldSolid;
  readonly groups: number;
}

interface Located extends PlacedSolid {
  readonly x: number;
  readonly z: number;
}

/**
 * Colliders for a fixed list of solid props spread over the region (the road furniture): only
 * those around the player and the vehicle exist at a time, as for the scatter
 * (`systems/collision/solid-reach.ts`).
 */
export class StaticSolids {
  private readonly set: SolidSet;
  private readonly gate = new ReachGate();
  private items: readonly Located[] = [];
  private version = 0;

  constructor(physics: PhysicsApi) {
    this.set = new SolidSet(physics);
  }

  get size(): number {
    return this.set.size;
  }

  /** Replaces the props; colliders of props that left go at the next update. */
  setItems(items: readonly PlacedSolid[]): void {
    this.items = items.map((item) => ({ ...item, ...solidCenter(item.solid) }));
    this.version += 1;
  }

  update(now: number): void {
    const focuses = currentFocuses();
    if (!this.gate.due(focuses, this.version, now)) return;
    const kept = new Set<string>();
    for (const item of this.items) {
      if (!keepSolid(focuses, item.x, item.z, this.set.has(item.key))) continue;
      kept.add(item.key);
      this.set.add(item.key, item.solid, item.groups);
    }
    this.set.retain((key) => kept.has(key));
  }

  dispose(): void {
    this.set.clear();
    this.gate.reset();
  }
}

/**
 * Fixed colliders for solid props that always collide while the component is mounted (Town,
 * a location's trees and rocks): made in a layout effect, freed in its cleanup.
 */
export function useFixedSolids(items: readonly PlacedSolid[]): void {
  const physics = usePhysics();
  useLayoutEffect(() => {
    const made = items.flatMap((item) => {
      const collider = createSolidCollider(physics, item.solid, item.groups);
      if (collider !== undefined) tagCollider(collider.handle, item.key);
      return collider === undefined ? [] : [collider];
    });
    return () => {
      for (const collider of made) {
        untagCollider(collider.handle);
        removeColliderSafely(physics, collider);
      }
    };
  }, [physics, items]);
}
