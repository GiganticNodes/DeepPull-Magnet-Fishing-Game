import {
  BUFFER_DYNAMIC,
  Entity,
  Mesh,
  MeshInstance,
  VertexBuffer,
  VertexFormat,
  type AppBase,
  type GraphicsDevice,
  type Material,
} from 'playcanvas';

import { IMPOSTOR_FLOATS, writeImpostorInstance } from './impostor-views.ts';

/**
 * The far trees of one kind in one draw call: a quad per tree, instanced, drawn with the
 * impostor material (`impostor-material.ts`), which turns each quad toward the camera. The
 * copies are filled between `begin` and `end` like an `InstanceBatch`, but each carries its
 * fade band and breeze phase in the spare row of its matrix (`writeImpostorInstance`), so this
 * batch has its own buffer and never goes through the blend passes of `InstanceBatch`: the
 * material is an alpha-tested cutout drawn in the opaque pass. Not culled (the copies surround
 * the camera), casting no shadow. The batch owns its entity, quad, and buffer, not the material.
 */

/** The quad: corners from -1 to 1, facing +Z (the shader turns it). */
function quadMesh(device: GraphicsDevice): Mesh {
  const mesh = new Mesh(device);
  mesh.setPositions(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]));
  mesh.setNormals(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]));
  mesh.setUvs(0, new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]));
  mesh.setIndices(new Uint16Array([0, 1, 2, 0, 2, 3]));
  mesh.update();
  return mesh;
}

export class ImpostorBatch {
  /** The entity that draws the copies. Hang it under a parent; `dispose` destroys it. */
  readonly entity: Entity;
  private readonly device: GraphicsDevice;
  private readonly instance: MeshInstance;
  private buffer: VertexBuffer;
  private data: Float32Array;
  private count = 0;
  private drawn = 0;

  constructor(app: AppBase, material: Material, name = 'impostors', capacity = 256) {
    this.device = app.graphicsDevice;
    this.data = new Float32Array(Math.max(1, capacity) * IMPOSTOR_FLOATS);
    this.buffer = this.createBuffer(this.data);
    this.instance = new MeshInstance(quadMesh(this.device), material);
    this.instance.setInstancing(this.buffer, false);
    this.instance.instancingCount = 0;
    this.entity = new Entity(name, app);
    this.entity.addComponent('render', {
      meshInstances: [this.instance],
      castShadows: false,
      receiveShadows: false,
    });
    this.entity.enabled = false;
  }

  /** How many copies are drawn. */
  get size(): number {
    return this.drawn;
  }

  /** The matrices of the buffer, the copies pushed since `begin` first. */
  get matrices(): Float32Array {
    return this.data;
  }

  begin(): void {
    this.count = 0;
  }

  /**
   * Adds a tree at `(x, y, z)` turned by `heading` and scaled by `scale`, as its near levels
   * stand, fading in from `fadeFrom` meters over `fadeWidth`, its breeze at `phase`.
   */
  push(
    x: number,
    y: number,
    z: number,
    heading: number,
    scale: number,
    fadeFrom: number,
    fadeWidth: number,
    phase: number,
  ): void {
    if ((this.count + 1) * IMPOSTOR_FLOATS > this.data.length) this.grow();
    writeImpostorInstance(
      this.data,
      this.count * IMPOSTOR_FLOATS,
      x,
      y,
      z,
      heading,
      scale,
      fadeFrom,
      fadeWidth,
      phase,
    );
    this.count += 1;
  }

  /** Shows the copies pushed since `begin` and uploads only them. */
  end(): void {
    const { count } = this;
    this.drawn = count;
    this.instance.instancingCount = count;
    this.entity.enabled = count > 0;
    if (count > 0) this.buffer.unlock(0, count * IMPOSTOR_FLOATS * 4);
  }

  dispose(): void {
    this.entity.destroy();
    this.buffer.destroy();
  }

  private createBuffer(data: Float32Array): VertexBuffer {
    return new VertexBuffer(
      this.device,
      VertexFormat.getDefaultInstancingFormat(this.device),
      data.length / IMPOSTOR_FLOATS,
      { usage: BUFFER_DYNAMIC, data },
    );
  }

  private grow(): void {
    const data = new Float32Array(this.data.length * 2);
    data.set(this.data);
    const old = this.buffer;
    this.data = data;
    this.buffer = this.createBuffer(data);
    this.instance.setInstancing(this.buffer, false);
    old.destroy();
  }
}
