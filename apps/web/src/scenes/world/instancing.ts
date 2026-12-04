import {
  BoundingBox,
  BUFFER_DYNAMIC,
  Entity,
  MeshInstance,
  SHADERLANGUAGE_GLSL,
  ShaderChunks,
  StandardMaterial,
  VertexBuffer,
  VertexFormat,
  type AppBase,
  type GraphicsDevice,
  type Material,
  type Mesh,
} from 'playcanvas';

/**
 * Instancing helpers of the region (ADR 0003, ADR 0010): a batch of copies of one prop drawn in
 * one call (`MeshInstance.setInstancing` with one 4x4 matrix per copy), filled from plain numbers
 * without allocating, and a material that draws an instance only on one side of a distance from
 * the camera. A near batch and a far batch of the same trees, with complementary materials,
 * switch between two levels of detail on the graphics card, exactly at the split distance and
 * without refilling the far batch as the camera moves.
 *
 * The distance test sits in PlayCanvas's `transformCoreVS` chunk, which every pass of a material
 * uses, the shadow pass included: a copy outside its distances casts no shadow either, without
 * the separate depth material three needed.
 */

/** The camera position on the ground (x, z), shared by every distance material. */
export const LOD_CAMERA = new Float32Array(2);

/** Moves the camera every distance material measures from. Call once per frame. */
export function setLodCamera(x: number, z: number): void {
  LOD_CAMERA[0] = x;
  LOD_CAMERA[1] = z;
}

export type LodSide = 'near' | 'far';

export interface LodMaterial {
  readonly material: Material;
  /** Moves the split distance, in meters. */
  readonly setSplit: (meters: number) => void;
}

// An instance on the wrong side of the split collapses to a point and draws nothing. The
// translation of an instance is the fourth column of its matrix, `instance_line4`.
const LOD_UNIFORMS = /* glsl */ `
uniform vec2 uLodCamera;
uniform float uLodSplit;
uniform float uLodNear;
`;
const LOD_TEST = /* glsl */ `
#ifdef INSTANCING
  float lodDistance = distance(instance_line4.xz, uLodCamera);
  float lodInside = step(lodDistance, uLodSplit);
  localPos *= mix(1.0 - lodInside, lodInside, uLodNear);
#endif
`;

// An instance outside the band [from, to) collapses to a point and draws nothing.
const BAND_UNIFORMS = /* glsl */ `
uniform vec2 uLodCamera;
uniform vec2 uBand;
`;
const BAND_TEST = /* glsl */ `
#ifdef INSTANCING
  float bandDistance = distance(instance_line4.xz, uLodCamera);
  localPos *= step(uBand.x, bandDistance) * (1.0 - step(uBand.y, bandDistance));
#endif
`;

/** Where the test goes: the end of `getLocalPosition` in PlayCanvas's `transformCoreVS`. */
const LOCAL_POSITION_RETURN = 'return localPos;';

/**
 * PlayCanvas's `transformCoreVS` with uniforms in front and a test before the local position of
 * a vertex is returned. Throws when the engine's chunk no longer has that place, so an engine
 * upgrade cannot silently draw every instance at every distance.
 */
export function distanceChunk(device: GraphicsDevice, uniforms: string, test: string): string {
  const core = ShaderChunks.get(device, SHADERLANGUAGE_GLSL).get('transformCoreVS') as
    string | undefined;
  if (core?.split(LOCAL_POSITION_RETURN).length !== 2) {
    throw new Error('transformCoreVS of this PlayCanvas has no single local position return.');
  }
  return uniforms + core.replace(LOCAL_POSITION_RETURN, `${test}\n${LOCAL_POSITION_RETURN}`);
}

function withDistanceTest(
  device: GraphicsDevice,
  base: Material,
  uniforms: string,
  test: string,
): Material {
  const material = base.clone();
  material
    .getShaderChunks(SHADERLANGUAGE_GLSL)
    .set('transformCoreVS', distanceChunk(device, uniforms, test));
  // The chunk API these chunks follow (PlayCanvas 2.8 and later).
  material.shaderChunksVersion = '2.8';
  // Stored by reference: the frame's camera reaches every distance material.
  material.setParameter('uLodCamera', LOD_CAMERA);
  return material;
}

/**
 * A copy of `base` that draws instances within `split` meters of the camera (`near`) or beyond
 * it (`far`). Every such material compiles to one shared program. The caller destroys it.
 */
export function createLodMaterial(
  device: GraphicsDevice,
  base: Material,
  side: LodSide,
  split: number,
): LodMaterial {
  const material = withDistanceTest(device, base, LOD_UNIFORMS, LOD_TEST);
  material.setParameter('uLodSplit', split);
  material.setParameter('uLodNear', side === 'near' ? 1 : 0);
  material.update();
  return {
    material,
    setSplit: (meters) => {
      material.setParameter('uLodSplit', meters);
    },
  };
}

/** Farther than any distance in the world: the end of an endless band. */
const ENDLESS_METERS = 1e9;

/**
 * A copy of `base` that draws the instances from `from` up to `to` meters from the camera on
 * the ground (`to` may be `Infinity`): the bands of the scatter field
 * (`systems/terrain/scatter-bands.ts`). Every such material compiles to one shared program;
 * the distances are fixed per band. The caller destroys it.
 */
export function createBandMaterial(
  device: GraphicsDevice,
  base: Material,
  from: number,
  to: number,
): Material {
  const material = withDistanceTest(device, base, BAND_UNIFORMS, BAND_TEST);
  material.setParameter('uBand', new Float32Array([from, Math.min(to, ENDLESS_METERS)]));
  material.update();
  return material;
}

/** The flat shaded vertex color material of the placeholder props. */
export function createPropMaterial(): StandardMaterial {
  const material = new StandardMaterial();
  material.diffuseVertexColor = true;
  material.flatShading = true;
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = 0.05;
  material.update();
  return material;
}

/** Floats per instance: one 4x4 matrix. */
const FLOATS_PER_INSTANCE = 16;

/**
 * Copies of one mesh drawn in one call, with room that grows when needed. Fill it between
 * `begin` and `end`; nothing is allocated unless it has to grow. The batch owns its entity and
 * its instance buffer, not the mesh or the material: destroy those yourself.
 */
export class InstanceBatch {
  /** The entity that draws the copies. Hang it under a parent; `dispose` destroys it. */
  readonly entity: Entity;
  private readonly device: GraphicsDevice;
  private readonly instance: MeshInstance;
  private buffer: VertexBuffer;
  private matrices: Float32Array;
  private count = 0;
  private drawn = 0;
  /** The box around the copies pushed since `begin`, and the radius of the mesh around them. */
  private minX = 0;
  private minY = 0;
  private minZ = 0;
  private maxX = 0;
  private maxY = 0;
  private maxZ = 0;
  private largestScale = 0;
  private readonly radius: number;
  private readonly bounds = new BoundingBox();

  constructor(
    app: AppBase,
    mesh: Mesh,
    material: Material,
    shadows: { readonly cast: boolean; readonly receive: boolean },
    capacity = 64,
  ) {
    this.device = app.graphicsDevice;
    this.instance = new MeshInstance(mesh, material);
    this.radius = mesh.aabb.center.length() + mesh.aabb.halfExtents.length();
    this.matrices = new Float32Array(capacity * FLOATS_PER_INSTANCE);
    this.buffer = this.createBuffer(this.matrices);
    // Instances are spread around the camera: their bounds would always meet the view anyway,
    // so the batch is never culled (`setInstancing` turns culling off).
    this.instance.setInstancing(this.buffer);
    this.instance.instancingCount = 0;
    this.entity = new Entity('instances', app);
    this.entity.addComponent('render', {
      meshInstances: [this.instance],
      castShadows: shadows.cast,
      receiveShadows: shadows.receive,
    });
    this.entity.enabled = false;
  }

  private createBuffer(data: Float32Array): VertexBuffer {
    return new VertexBuffer(
      this.device,
      VertexFormat.getDefaultInstancingFormat(this.device),
      data.length / FLOATS_PER_INSTANCE,
      { usage: BUFFER_DYNAMIC, data },
    );
  }

  private grow(): void {
    const matrices = new Float32Array(this.matrices.length * 2);
    matrices.set(this.matrices);
    const old = this.buffer;
    this.matrices = matrices;
    this.buffer = this.createBuffer(matrices);
    this.instance.setInstancing(this.buffer);
    old.destroy();
  }

  begin(): void {
    this.count = 0;
    this.minX = this.minY = this.minZ = Infinity;
    this.maxX = this.maxY = this.maxZ = -Infinity;
    this.largestScale = 0;
  }

  /** Adds a copy turned by `heading` around +Y and scaled per axis. */
  push(x: number, y: number, z: number, heading: number, sx: number, sy: number, sz: number) {
    if ((this.count + 1) * FLOATS_PER_INSTANCE > this.matrices.length) this.grow();
    const array = this.matrices;
    const offset = this.count * FLOATS_PER_INSTANCE;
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
    this.count += 1;
    this.minX = Math.min(this.minX, x);
    this.minY = Math.min(this.minY, y);
    this.minZ = Math.min(this.minZ, z);
    this.maxX = Math.max(this.maxX, x);
    this.maxY = Math.max(this.maxY, y);
    this.maxZ = Math.max(this.maxZ, z);
    this.largestScale = Math.max(this.largestScale, Math.abs(sx), Math.abs(sy), Math.abs(sz));
  }

  /**
   * Shows the copies pushed since `begin` and uploads only them. The bounds of the mesh instance
   * become a box around every copy: a directional light with shadow bounds drops the casters
   * whose bounds lie beyond its covered area along the light, and the bounds of an instanced
   * mesh would otherwise be those of one copy at the origin.
   */
  end(): void {
    const { count } = this;
    this.drawn = count;
    this.instance.instancingCount = count;
    this.entity.enabled = count > 0;
    if (count === 0) return;
    this.buffer.unlock(0, count * FLOATS_PER_INSTANCE * 4);
    const { bounds } = this;
    const reach = this.radius * this.largestScale;
    bounds.center.set(
      (this.minX + this.maxX) / 2,
      (this.minY + this.maxY) / 2,
      (this.minZ + this.maxZ) / 2,
    );
    bounds.halfExtents.set(
      (this.maxX - this.minX) / 2 + reach,
      (this.maxY - this.minY) / 2 + reach,
      (this.maxZ - this.minZ) / 2 + reach,
    );
    // Copied: the same box is set again at the next fill.
    this.instance.setCustomAabb(bounds);
  }

  /** How many copies are drawn. */
  get size(): number {
    return this.drawn;
  }

  dispose(): void {
    this.entity.destroy();
    this.buffer.destroy();
  }
}
