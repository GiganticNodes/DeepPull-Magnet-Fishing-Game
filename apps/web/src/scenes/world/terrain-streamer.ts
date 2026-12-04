import { Entity, MeshInstance, type AppBase, type Material } from 'playcanvas';

import type { PhysicsApi } from '../../engine/physics/physics-context.ts';
import type { RapierCollider } from '../../engine/physics/rapier.ts';
import {
  forgetTerrainCollider,
  noteTerrainCollider,
} from '../../systems/collision/terrain-colliders.ts';

import { worldCounters } from '../../screens/debug/world-counters.ts';
import {
  CHUNK_CELLS,
  CHUNK_METERS,
  chunkDistance,
  chunkKey,
  planStreaming,
} from '../../systems/terrain/chunks.ts';
import {
  buildChunkHeights,
  buildTerrainChunk,
  type TerrainChunk,
} from '../../systems/terrain/terrain-chunk.ts';
import type { TerrainReply, TerrainRequest } from '../../systems/terrain/terrain.worker.ts';
import { meshFromArrays } from '../../engine/scene/mesh-data.ts';

/**
 * Streams the terrain around the camera (ADR 0003): asks a worker to build the chunks within
 * the load radius, nearest first, turns each finished chunk into one mesh and one Rapier
 * heightfield collider, hides chunks that drift past the radius (`enabled`, not destroyed), and
 * drops chunks far past it. The ground under the camera always collides: if its chunk has not
 * arrived yet, its heights are computed on the spot. Without workers (an old browser, the test
 * environment), chunks are built on the main thread, one per frame.
 */

/** Chunks this close to the camera get a collider at once, before their mesh arrives. */
export const NEAR_COLLIDER_METERS = 100;
/** Requests the worker holds at a time: enough to keep it busy, few enough to stay current. */
const MAX_IN_FLIGHT = 3;

interface HeldChunk {
  readonly column: number;
  readonly row: number;
  visible: boolean;
  requested: boolean;
  chunk: TerrainChunk | undefined;
  /** The entity that draws the chunk. */
  mesh: Entity | undefined;
  collider: RapierCollider | undefined;
}

function startWorker(): Worker | undefined {
  if (typeof Worker === 'undefined') return undefined;
  try {
    return new Worker(new URL('../../systems/terrain/terrain.worker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    return undefined;
  }
}

export class TerrainStreamer {
  /** The chunk meshes hang under this entity. Hang it under a parent once. */
  readonly root: Entity;
  /** Changes whenever the set of visible chunks changes, so the scatter knows to refill. */
  version = 0;
  private readonly held = new Map<number, HeldChunk>();
  private worker: Worker | undefined;
  private started = false;
  private inFlight = 0;
  private readonly app: AppBase;
  private readonly physics: PhysicsApi;
  private readonly material: Material;

  constructor(app: AppBase, physics: PhysicsApi, material: Material) {
    this.app = app;
    this.physics = physics;
    this.material = material;
    this.root = new Entity('terrain', app);
  }

  /** Streams the chunks around a point of the ground. Call once per frame. */
  update(x: number, z: number, radius: number): void {
    if (!this.started) this.start();
    const plan = planStreaming(this.held, x, z, radius);
    for (const key of plan.evict) this.evict(key);
    for (const key of plan.hide) this.setVisible(key, false);
    for (const key of plan.show) this.setVisible(key, true);
    for (const { column, row } of plan.build) {
      this.held.set(chunkKey(column, row), {
        column,
        row,
        visible: true,
        requested: false,
        chunk: undefined,
        mesh: undefined,
        collider: undefined,
      });
    }
    this.colliderUnder(x, z);
    this.dispatch(x, z);
    let shown = 0;
    for (const chunk of this.held.values())
      if (chunk.visible && chunk.mesh !== undefined) shown += 1;
    worldCounters.loadedChunks = shown;
  }

  /** The chunks that are drawn now. */
  *visibleChunks(): Generator<TerrainChunk> {
    for (const held of this.held.values()) {
      if (held.visible && held.chunk !== undefined) yield held.chunk;
    }
  }

  /** Removes every chunk and stops the worker. The streamer starts over at the next update. */
  dispose(): void {
    for (const key of [...this.held.keys()]) this.evict(key);
    this.worker?.terminate();
    this.worker = undefined;
    this.started = false;
    this.inFlight = 0;
    worldCounters.loadedChunks = 0;
  }

  private start(): void {
    this.started = true;
    const worker = startWorker();
    if (worker === undefined) return;
    worker.onmessage = (event: MessageEvent<TerrainReply>) => {
      this.inFlight = Math.max(0, this.inFlight - 1);
      this.attach(event.data.key, event.data.chunk);
    };
    worker.onerror = () => {
      // The worker failed: build on the main thread from now on, again from the start.
      worker.terminate();
      this.worker = undefined;
      this.inFlight = 0;
      for (const held of this.held.values()) if (held.chunk === undefined) held.requested = false;
    };
    this.worker = worker;
  }

  /** Sends the nearest chunks that wait to the worker, or builds one here without a worker. */
  private dispatch(x: number, z: number): void {
    const waiting = [...this.held.entries()]
      .filter(([, held]) => !held.requested && held.visible)
      .sort(
        ([, a], [, b]) =>
          chunkDistance(a.column, a.row, x, z) - chunkDistance(b.column, b.row, x, z),
      );
    const worker = this.worker;
    if (worker === undefined) {
      const first = waiting[0];
      if (first === undefined) return;
      const [key, held] = first;
      held.requested = true;
      this.attach(key, buildTerrainChunk(held.column, held.row));
      return;
    }
    for (const [key, held] of waiting) {
      if (this.inFlight >= MAX_IN_FLIGHT) break;
      held.requested = true;
      this.inFlight += 1;
      const request: TerrainRequest = { key, column: held.column, row: held.row };
      worker.postMessage(request);
    }
  }

  /** Gives the chunks near the camera a collider now, from their heights alone if need be. */
  private colliderUnder(x: number, z: number): void {
    for (const held of this.held.values()) {
      if (held.collider !== undefined) continue;
      if (chunkDistance(held.column, held.row, x, z) > NEAR_COLLIDER_METERS) continue;
      this.addCollider(held, buildChunkHeights(held.column, held.row));
    }
  }

  private addCollider(held: HeldChunk, heights: Float32Array): void {
    const half = CHUNK_METERS / 2;
    const { world, rapier } = this.physics;
    const description = rapier.ColliderDesc.heightfield(CHUNK_CELLS, CHUNK_CELLS, heights, {
      x: CHUNK_METERS,
      y: 1,
      z: CHUNK_METERS,
    }).setTranslation(held.column * CHUNK_METERS + half, 0, held.row * CHUNK_METERS + half);
    held.collider = world.createCollider(description);
    noteTerrainCollider(world, held.collider);
  }

  private attach(key: number, chunk: TerrainChunk): void {
    const held = this.held.get(key);
    // The chunk was dropped while it was being built.
    if (held === undefined || held.chunk !== undefined) return;
    held.chunk = chunk;
    // Positions relative to the chunk's corner, normals as signed bytes, colors as bytes.
    const mesh = meshFromArrays(this.app.graphicsDevice, chunk);
    const entity = new Entity(`terrain-${key}`, this.app);
    entity.addComponent('render', {
      meshInstances: [new MeshInstance(mesh, this.material)],
      castShadows: false,
      receiveShadows: true,
    });
    entity.setLocalPosition(chunk.originX, 0, chunk.originZ);
    entity.enabled = held.visible;
    held.mesh = entity;
    this.root.addChild(entity);
    if (held.collider === undefined) this.addCollider(held, chunk.heights);
    this.version += 1;
  }

  private setVisible(key: number, visible: boolean): void {
    const held = this.held.get(key);
    if (held === undefined || held.visible === visible) return;
    held.visible = visible;
    if (held.mesh !== undefined) held.mesh.enabled = visible;
    this.version += 1;
  }

  private evict(key: number): void {
    const held = this.held.get(key);
    if (held === undefined) return;
    // Destroying the entity destroys its mesh instance and with it the chunk's mesh.
    held.mesh?.destroy();
    const collider = held.collider;
    if (collider !== undefined && this.physics.alive()) {
      const { world } = this.physics;
      try {
        // Rapier returns null for a handle it no longer knows, whatever its types say.
        const known = world.getCollider(collider.handle) as RapierCollider | null;
        forgetTerrainCollider(world, collider);
        if (known !== null) world.removeCollider(collider, false);
      } catch {
        // The physics world is already gone, and its colliders with it.
      }
    }
    this.held.delete(key);
    this.version += 1;
  }
}
