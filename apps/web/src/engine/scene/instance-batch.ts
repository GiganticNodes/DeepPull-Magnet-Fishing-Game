import {
  BoundingBox,
  BUFFER_DYNAMIC,
  Entity,
  MeshInstance,
  VertexBuffer,
  VertexFormat,
  type AppBase,
  type GraphicsDevice,
  type Mat4,
  type Material,
  type Mesh,
} from 'playcanvas';

import { backPassDistance, blendPasses } from './blend-passes.ts';

/**
 * Copies of one model drawn in one call per part (three's `InstancedMesh`, ADR 0003, ADR 0010):
 * `MeshInstance.setInstancing` with one 4x4 matrix per copy, filled between `begin` and `end`
 * from plain numbers or a matrix without allocating, with room that grows when needed. Every
 * part (a mesh with its material) draws the same copies.
 *
 * The bounds of the mesh instances become a box around every copy, in the entity's frame. An
 * instanced mesh instance is otherwise bounded by one copy at the origin, and a directional
 * light with shadow bounds drops the casters whose bounds lie beyond the area it covers: the
 * sun's shadow pass lost instanced casters that way. With `cull`, the camera culls the batch by
 * that box too; without it, the batch is drawn wherever the camera looks (props spread around
 * the camera would meet the view anyway).
 *
 * A blended part (the pipeline's glass in a hero material) is drawn in the passes of
 * `blendPasses`: its solid texels as an opaque cutout first, then its blend.
 *
 * The batch owns its entity and its instance buffer, not the meshes or the materials.
 */

export interface InstancedPart {
  readonly mesh: Mesh;
  readonly material: Material;
}

export interface InstanceBatchOptions {
  readonly cast: boolean;
  readonly receive: boolean;
  /** Cull the batch by the box around its copies. Off by default. */
  readonly cull?: boolean;
  /** The name of the entity. */
  readonly name?: string;
  /** Copies with room before the buffer grows. */
  readonly capacity?: number;
}

/** Floats per instance: one 4x4 matrix. */
const FLOATS_PER_INSTANCE = 16;

// Scratch box of `pushMatrix`: batches fill one at a time.
const PLACED = new BoundingBox();

export class InstanceBatch {
  /** The entity that draws the copies. Hang it under a parent; `dispose` destroys it. */
  readonly entity: Entity;
  private readonly device: GraphicsDevice;
  private readonly instances: readonly MeshInstance[];
  private buffer: VertexBuffer;
  private data: Float32Array;
  private count = 0;
  private drawn = 0;
  /** The box around the copies pushed since `begin`. */
  private minX = 0;
  private minY = 0;
  private minZ = 0;
  private maxX = 0;
  private maxY = 0;
  private maxZ = 0;
  /** The box around every part in the model's frame, and the radius around its origin. */
  private readonly partBounds = new BoundingBox();
  private readonly radius: number;
  private readonly bounds = new BoundingBox();

  constructor(app: AppBase, parts: readonly InstancedPart[], options: InstanceBatchOptions) {
    this.device = app.graphicsDevice;
    const capacity = Math.max(1, options.capacity ?? 64);
    this.data = new Float32Array(capacity * FLOATS_PER_INSTANCE);
    this.buffer = this.createBuffer(this.data);
    const cull = options.cull ?? false;
    // A blended part draws its solid texels first and then its blend (`blendPasses`), as a
    // placed model does: without it a parked car was an open, see-through cage.
    this.instances = parts.flatMap(({ mesh, material }) =>
      blendPasses(material).map((pass) => {
        const instance = new MeshInstance(mesh, pass.material);
        if (pass.back) instance.calculateSortDistance = backPassDistance;
        instance.setInstancing(this.buffer, cull);
        instance.instancingCount = 0;
        return instance;
      }),
    );
    for (const [index, { mesh }] of parts.entries()) {
      if (index === 0) this.partBounds.copy(mesh.aabb);
      else this.partBounds.add(mesh.aabb);
    }
    const { center, halfExtents } = this.partBounds;
    this.radius = parts.length === 0 ? 0 : center.length() + halfExtents.length();
    this.entity = new Entity(options.name ?? 'instances', app);
    this.entity.addComponent('render', {
      meshInstances: [...this.instances],
      castShadows: options.cast,
      receiveShadows: options.receive,
    });
    this.entity.enabled = false;
  }

  /** A batch of one mesh drawn with one material. */
  static of(
    app: AppBase,
    mesh: Mesh,
    material: Material,
    options: InstanceBatchOptions,
  ): InstanceBatch {
    return new InstanceBatch(app, [{ mesh, material }], options);
  }

  /** The matrices of the buffer, the copies pushed since `begin` first. */
  get matrices(): Float32Array {
    return this.data;
  }

  /** How many copies are drawn. */
  get size(): number {
    return this.drawn;
  }

  /** True when the copies cast shadows. */
  get casts(): boolean {
    return this.entity.render?.castShadows ?? false;
  }

  begin(): void {
    this.count = 0;
    this.minX = this.minY = this.minZ = Infinity;
    this.maxX = this.maxY = this.maxZ = -Infinity;
  }

  /**
   * Adds a copy turned by `heading` around +Y and scaled per axis. Its bounds are the radius of
   * the model around its origin, at the largest scale: cheap for thousands of props.
   */
  push(x: number, y: number, z: number, heading: number, sx: number, sy: number, sz: number) {
    const offset = this.reserve();
    const array = this.data;
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    // Column-major translation * rotation about Y * scale.
    array[offset] = cos * sx;
    array[offset + 1] = 0;
    array[offset + 2] = -sin * sx;
    array[offset + 3] = 0;
    array[offset + 4] = 0;
    array[offset + 5] = sy;
    array[offset + 6] = 0;
    array[offset + 7] = 0;
    array[offset + 8] = sin * sz;
    array[offset + 9] = 0;
    array[offset + 10] = cos * sz;
    array[offset + 11] = 0;
    array[offset + 12] = x;
    array[offset + 13] = y;
    array[offset + 14] = z;
    array[offset + 15] = 1;
    const reach = this.radius * Math.max(Math.abs(sx), Math.abs(sy), Math.abs(sz));
    this.expand(x - reach, y - reach, z - reach, x + reach, y + reach, z + reach);
  }

  /** Adds a copy with any transform. Its bounds are the box of the parts, transformed. */
  pushMatrix(matrix: Mat4): void {
    const offset = this.reserve();
    this.data.set(matrix.data, offset);
    PLACED.setFromTransformedAabb(this.partBounds, matrix);
    const min = PLACED.getMin();
    const max = PLACED.getMax();
    this.expand(min.x, min.y, min.z, max.x, max.y, max.z);
  }

  /** Shows the copies pushed since `begin`, uploads only them, and bounds them. */
  end(): void {
    const { count } = this;
    this.drawn = count;
    for (const instance of this.instances) instance.instancingCount = count;
    this.entity.enabled = count > 0;
    if (count === 0) return;
    this.buffer.unlock(0, count * FLOATS_PER_INSTANCE * 4);
    const { bounds } = this;
    bounds.center.set(
      (this.minX + this.maxX) / 2,
      (this.minY + this.maxY) / 2,
      (this.minZ + this.maxZ) / 2,
    );
    bounds.halfExtents.set(
      (this.maxX - this.minX) / 2,
      (this.maxY - this.minY) / 2,
      (this.maxZ - this.minZ) / 2,
    );
    // Copied: the same box is set again at the next fill.
    for (const instance of this.instances) instance.setCustomAabb(bounds);
  }

  dispose(): void {
    this.entity.destroy();
    this.buffer.destroy();
  }

  private createBuffer(data: Float32Array): VertexBuffer {
    return new VertexBuffer(
      this.device,
      VertexFormat.getDefaultInstancingFormat(this.device),
      data.length / FLOATS_PER_INSTANCE,
      { usage: BUFFER_DYNAMIC, data },
    );
  }

  /** The offset of the next copy, after growing the buffer if it is full. */
  private reserve(): number {
    if ((this.count + 1) * FLOATS_PER_INSTANCE > this.data.length) this.grow();
    const offset = this.count * FLOATS_PER_INSTANCE;
    this.count += 1;
    return offset;
  }

  private grow(): void {
    const data = new Float32Array(this.data.length * 2);
    data.set(this.data);
    const old = this.buffer;
    this.data = data;
    this.buffer = this.createBuffer(data);
    for (const instance of this.instances) instance.setInstancing(this.buffer, instance.cull);
    old.destroy();
  }

  private expand(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
  ): void {
    this.minX = Math.min(this.minX, minX);
    this.minY = Math.min(this.minY, minY);
    this.minZ = Math.min(this.minZ, minZ);
    this.maxX = Math.max(this.maxX, maxX);
    this.maxY = Math.max(this.maxY, maxY);
    this.maxZ = Math.max(this.maxZ, maxZ);
  }
}
