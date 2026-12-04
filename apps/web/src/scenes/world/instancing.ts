import {
  Group,
  InstancedMesh,
  MeshDepthMaterial,
  MeshStandardMaterial,
  RGBADepthPacking,
  Vector2,
  type BufferGeometry,
  type Material,
} from 'three';

/**
 * Instancing helpers of the region (ADR 0003): a batch of copies of one prop drawn in one call,
 * filled from plain numbers without allocating, and a material that draws an instance only on
 * one side of a distance from the camera. A near batch and a far batch of the same trees, with
 * complementary materials, switch between two levels of detail on the graphics card, exactly at
 * the split distance and without refilling the far batch as the camera moves.
 */

/** The camera position on the ground, shared by every distance material. Written each frame. */
export const LOD_CAMERA = { value: new Vector2() };

export type LodSide = 'near' | 'far';

export interface LodMaterial {
  readonly material: Material;
  /** The split distance in meters; change `value` to move it. */
  readonly split: { value: number };
}

const LOD_UNIFORMS = /* glsl */ `#include <common>
uniform vec2 uLodCamera;
uniform float uLodSplit;
uniform float uLodNear;`;

// An instance on the wrong side of the split collapses to a point and draws nothing.
const LOD_TEST = /* glsl */ `#include <begin_vertex>
#ifdef USE_INSTANCING
  float lodDistance = distance(vec2(instanceMatrix[3][0], instanceMatrix[3][2]), uLodCamera);
  float lodInside = step(lodDistance, uLodSplit);
  transformed *= mix(1.0 - lodInside, lodInside, uLodNear);
#endif`;

/**
 * A copy of `base` that draws instances within `split` meters of the camera (`near`) or beyond
 * it (`far`). Every such material compiles to one shared program.
 */
export function createLodMaterial(base: Material, side: LodSide, split: number): LodMaterial {
  const material = base.clone();
  const splitUniform = { value: split };
  const nearUniform = { value: side === 'near' ? 1 : 0 };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLodCamera = LOD_CAMERA;
    shader.uniforms.uLodSplit = splitUniform;
    shader.uniforms.uLodNear = nearUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', LOD_UNIFORMS)
      .replace('#include <begin_vertex>', LOD_TEST);
  };
  material.customProgramCacheKey = () => 'deeppull-lod';
  return { material, split: splitUniform };
}

const BAND_UNIFORMS = /* glsl */ `#include <common>
uniform vec2 uLodCamera;
uniform vec2 uBand;`;

// An instance outside the band [from, to) collapses to a point and draws nothing.
const BAND_TEST = /* glsl */ `#include <begin_vertex>
#ifdef USE_INSTANCING
  float bandDistance = distance(vec2(instanceMatrix[3][0], instanceMatrix[3][2]), uLodCamera);
  transformed *= step(uBand.x, bandDistance) * (1.0 - step(uBand.y, bandDistance));
#endif`;

/** Farther than any distance in the world: the end of an endless band. */
const ENDLESS_METERS = 1e9;

/**
 * A copy of `base` that draws the instances from `from` up to `to` meters from the camera on
 * the ground (`to` may be `Infinity`): the bands of the scatter field
 * (`systems/terrain/scatter-bands.ts`). Every such material compiles to one shared program;
 * the distances are fixed per band.
 */
export function createBandMaterial(base: Material, from: number, to: number): Material {
  const material = base.clone();
  const band = { value: new Vector2(from, Math.min(to, ENDLESS_METERS)) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLodCamera = LOD_CAMERA;
    shader.uniforms.uBand = band;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', BAND_UNIFORMS)
      .replace('#include <begin_vertex>', BAND_TEST);
  };
  material.customProgramCacheKey = () => 'deeppull-band';
  return material;
}

/**
 * The shadow depth material of a band: the same distance test in the shadow pass, so a prop
 * outside the band casts no shadow either (three gives it the alpha map and test of the band's
 * own material when it draws the shadow).
 */
export function createBandDepthMaterial(from: number, to: number): MeshDepthMaterial {
  const material = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  const band = { value: new Vector2(from, Math.min(to, ENDLESS_METERS)) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLodCamera = LOD_CAMERA;
    shader.uniforms.uBand = band;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', BAND_UNIFORMS)
      .replace('#include <begin_vertex>', BAND_TEST);
  };
  material.customProgramCacheKey = () => 'deeppull-band-depth';
  return material;
}

/** The flat shaded vertex color material of the placeholder props. */
export function createPropMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.95,
    metalness: 0,
  });
}

/**
 * Copies of one geometry drawn in one call, with room that grows when needed. Fill it between
 * `begin` and `end`; nothing is allocated unless it has to grow.
 */
export class InstanceBatch {
  readonly group = new Group();
  private mesh: InstancedMesh;
  private count = 0;
  private readonly geometry: BufferGeometry;
  private readonly material: Material;
  private readonly shadows: {
    readonly cast: boolean;
    readonly receive: boolean;
    /** The material of the shadow pass, when it must differ from three's own. */
    readonly depth?: Material | undefined;
  };

  constructor(
    geometry: BufferGeometry,
    material: Material,
    shadows: {
      readonly cast: boolean;
      readonly receive: boolean;
      readonly depth?: Material | undefined;
    },
    capacity = 64,
  ) {
    this.geometry = geometry;
    this.material = material;
    this.shadows = shadows;
    this.mesh = this.createMesh(capacity);
  }

  private createMesh(capacity: number): InstancedMesh {
    const mesh = new InstancedMesh(this.geometry, this.material, capacity);
    // Instances are spread around the camera: their bounds would always meet the view anyway.
    mesh.frustumCulled = false;
    mesh.castShadow = this.shadows.cast;
    mesh.receiveShadow = this.shadows.receive;
    if (this.shadows.depth !== undefined) mesh.customDepthMaterial = this.shadows.depth;
    mesh.matrixAutoUpdate = false;
    mesh.count = 0;
    mesh.visible = false;
    this.group.add(mesh);
    return mesh;
  }

  private grow(): void {
    const old = this.mesh;
    const next = this.createMesh(old.instanceMatrix.count * 2);
    next.instanceMatrix.array.set(old.instanceMatrix.array);
    this.group.remove(old);
    old.dispose();
    this.mesh = next;
  }

  begin(): void {
    this.count = 0;
  }

  /** Adds a copy turned by `heading` around +Y and scaled per axis. */
  push(x: number, y: number, z: number, heading: number, sx: number, sy: number, sz: number) {
    if (this.count >= this.mesh.instanceMatrix.count) this.grow();
    const array = this.mesh.instanceMatrix.array;
    const offset = this.count * 16;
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
  }

  /** Shows the copies pushed since `begin` and uploads only them. */
  end(): void {
    const { mesh, count } = this;
    mesh.count = count;
    mesh.visible = count > 0;
    const matrices = mesh.instanceMatrix;
    matrices.clearUpdateRanges();
    if (count > 0) {
      matrices.addUpdateRange(0, count * 16);
      matrices.needsUpdate = true;
    }
  }

  /** How many copies are drawn. */
  get size(): number {
    return this.mesh.count;
  }

  dispose(): void {
    this.group.remove(this.mesh);
    this.mesh.dispose();
  }
}
