import {
  BoundingBox,
  BoundingSphere,
  CULLFACE_NONE,
  Entity,
  MeshInstance,
  SEMANTIC_ATTR11,
  SEMANTIC_ATTR12,
  SEMANTIC_ATTR14,
  SEMANTIC_ATTR15,
  SHADERLANGUAGE_GLSL,
  ShaderChunks,
  StandardMaterial,
  Vec3,
  VertexBuffer,
  VertexFormat,
  type AppBase,
  type Entity as CameraEntity,
  type GraphicsDevice,
  type Material,
  type Mesh,
  type Texture,
} from 'playcanvas';

import { meshFromArrays } from '../../engine/scene/mesh-data.ts';
import type { Quality } from '../../systems/quality.ts';
import { chunkKey } from '../../systems/terrain/chunks.ts';
import {
  CLUMP_HEIGHT,
  CLUMP_STRIDE,
  FULL_SHARE,
  EDGE_DENSITY,
  GRASS_BEND,
  GRASS_BREEZE,
  GRASS_CLUMP_TRIANGLES,
  GRASS_PRESETS,
  GRASS_SHARE_GLSL,
  GRASS_TILE_METERS,
  GRASS_WAVE,
  chunkGround,
  chunkOfTile,
  clumpGeometry,
  planDrawCounts,
  tileClumps,
  tilesWithin,
} from '../../systems/terrain/grass-layer.ts';
import type { TerrainChunk } from '../../systems/terrain/terrain-chunk.ts';
import { registerWetSurface } from '../sky/wet-surfaces.ts';
import { FOLIAGE_BEND_GLSL } from './foliage-bend.ts';
import { createHoledMaterial } from './ground-holes.ts';
import { LOD_CAMERA } from './instancing.ts';

/**
 * The grass blades near the camera (ADR 0007 point 8, presentation only): tiles of
 * `GRASS_TILE_METERS` around the camera, each one instanced draw of blade clumps
 * (`systems/terrain/grass-layer.ts` places them), built a few per frame from the terrain chunk
 * under them and kept while near. Each clump takes the tint of the ground it stands on (with
 * the same lush and dry patches as the ground splat), sways in the shared breeze and parts
 * around the player, the vehicle, and the animals (`foliage-bend.ts`), and shrinks away with
 * distance by its rank, so the far edge thins without popping. The blades cast no shadow,
 * receive the sun's, darken in the rain like the ground, and are cut out of the ground holes of
 * the locations. The preset sets the radius, the density, and a cap on the clumps of a frame;
 * on low there are none.
 */

/** What the field drew in the last frame, for development checks (`window.deepPullGrass`). */
export const grassStats = { clumps: 0, tiles: 0, triangles: 0 };
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).deepPullGrass = grassStats;
}

/** Floats per clump in the instance buffer: one 4x4 matrix carrying the tint and the rank. */
const FLOATS = 16;
/** Milliseconds a frame may spend building tiles. */
const BUILD_BUDGET_MS = 2.5;
/** Tiles drop their buffers once this far past the radius. */
const EVICT_MARGIN = 40;

const INSTANCE_CHUNK = /* glsl */ `
attribute vec4 instance_line1;
attribute vec4 instance_line2;
attribute vec4 instance_line3;
attribute vec4 instance_line4;
// The tint (rgb) and the rank (a) ride in the fourth row of the instance matrix.
vec4 dGrassInstance;
mat4 getModelMatrix() {
  dGrassInstance = vec4(instance_line1.w, instance_line2.w, instance_line3.w, instance_line4.w);
  return matrix_model * mat4(
    vec4(instance_line1.xyz, 0.0),
    vec4(instance_line2.xyz, 0.0),
    vec4(instance_line3.xyz, 0.0),
    vec4(instance_line4.xyz, 1.0));
}
`;

const SHAPE_GLSL = /* glsl */ `
${FOLIAGE_BEND_GLSL}
${GRASS_SHARE_GLSL}
uniform vec2 uLodCamera;
uniform vec3 uGrassFade;
uniform sampler2D uGroundMacro;
varying vec4 vGrassTint;

vec3 grassShape(vec3 posW, vec3 localPos, mat4 model) {
  vec3 root = model[3].xyz;
  float share = grassShare(distance(root.xz, uLodCamera), uGrassFade);
  float keep = 1.0 - smoothstep(share - 0.12, share, dGrassInstance.a);

  // The lush and dry patches of the ground splat, so the blades match the ground under them.
  vec4 macro = texture2D(uGroundMacro, root.xz * (1.0 / 170.0));
  vec4 macroNear = texture2D(uGroundMacro, root.xz * (1.0 / 41.0) + vec2(0.31, 0.67));
  vec3 patchTint = mix(vec3(0.9, 1.0, 0.88), vec3(1.1, 1.04, 0.84), smoothstep(0.3, 0.75, macro.g));
  patchTint *= mix(0.9, 1.07, macro.r) * mix(0.95, 1.04, macroNear.r);
  vGrassTint = vec4(dGrassInstance.rgb * patchTint, dGrassInstance.a);

  posW = foliageBend(posW, localPos, model);
  // Waves of wind running over the meadow.
  float rise = clamp(localPos.y / ${CLUMP_HEIGHT.toFixed(3)}, 0.0, 1.0);
  float wave = sin(uFoliageWind.w * 1.9 - dot(root.xz, uFoliageWind.xy) * 0.45) * 0.5 + 0.5;
  posW.xz += uFoliageWind.xy * (uFoliageWind.z * ${GRASS_WAVE.toFixed(3)} * wave * rise * rise * length(model[1].xyz));
  return root + (posW - root) * keep;
}
`;

const DIFFUSE_CHUNK = /* glsl */ `
uniform vec3 material_diffuse;
varying vec4 vGrassTint;
void getAlbedo() {
  // Height share (r) and blade tone (b); the varying exists only where PlayCanvas declares it.
  #ifdef STD_DIFFUSE_VERTEX
  vec4 blade = vVertexColor;
  #else
  vec4 blade = vec4(0.6, 0.0, 0.5, 1.0);
  #endif
  float up = blade.r;
  vec3 tint = vGrassTint.rgb;
  // Darker in the clump's heart, lighter and warmer toward the tips.
  vec3 color = mix(tint * 0.55, tint * vec3(1.12, 1.1, 0.9), up);
  color *= mix(0.84, 1.14, blade.b);
  // A few clumps flower.
  float pick = fract(vGrassTint.a * 211.7);
  float flower = step(pick, 0.035) * smoothstep(0.8, 0.97, up);
  vec3 bloom = mix(vec3(0.85, 0.72, 0.18), vec3(0.82, 0.8, 0.74), step(0.45, fract(pick * 37.1)));
  dAlbedo = material_diffuse * mix(color, bloom, flower);
}
`;

/** Where the shape goes: right after the world position of `transformVS`. */
const WORLD_POSITION = 'vec4 posW = modelMatrix * vec4(localPos, 1.0);';

function transformChunk(device: GraphicsDevice): string {
  const transform = ShaderChunks.get(device, SHADERLANGUAGE_GLSL).get('transformVS') as
    string | undefined;
  if (transform?.split(WORLD_POSITION).length !== 2) {
    throw new Error('transformVS of this PlayCanvas has no single world position line.');
  }
  return (
    SHAPE_GLSL +
    transform.replace(
      WORLD_POSITION,
      `${WORLD_POSITION}\n\tposW.xyz = grassShape(posW.xyz, localPos, modelMatrix);`,
    )
  );
}

/** The material of the blades, cut out of the ground holes and wet in the rain. */
export function createGrassMaterial(device: GraphicsDevice, macro: Texture | undefined): Material {
  const base = new StandardMaterial();
  base.name = 'grass-blades';
  base.diffuseVertexColor = true;
  base.useMetalness = true;
  base.metalness = 0;
  base.gloss = 0.12;
  base.cull = CULLFACE_NONE;
  const chunks = base.getShaderChunks(SHADERLANGUAGE_GLSL);
  chunks.set('transformInstancingVS', INSTANCE_CHUNK);
  // PlayCanvas maps the instance rows only for its own instancing chunk: map them for ours, on
  // the semantics of the default instancing format.
  base.setAttribute('instance_line1', SEMANTIC_ATTR11);
  base.setAttribute('instance_line2', SEMANTIC_ATTR12);
  base.setAttribute('instance_line3', SEMANTIC_ATTR14);
  base.setAttribute('instance_line4', SEMANTIC_ATTR15);
  chunks.set('transformVS', transformChunk(device));
  chunks.set('diffusePS', DIFFUSE_CHUNK);
  base.shaderChunksVersion = '2.8';
  // Grass: base at 0, the clump's height, and the bend and breeze of a grass tuft (the clumps
  // keep their reach with these off the roads: `clumpReach`).
  base.setParameter('uFoliageShape', new Float32Array([0, CLUMP_HEIGHT, GRASS_BEND, GRASS_BREEZE]));
  base.setParameter('uLodCamera', LOD_CAMERA);
  if (macro !== undefined) base.setParameter('uGroundMacro', macro);
  base.update();
  const material = createHoledMaterial(base);
  registerWetSurface(material, 'ground');
  return material;
}

interface GrassTile {
  readonly column: number;
  readonly row: number;
  readonly density: number;
  readonly count: number;
  readonly clumps: Float32Array;
  readonly entity: Entity | undefined;
  readonly instance: MeshInstance | undefined;
  readonly buffer: VertexBuffer | undefined;
  readonly sphere: BoundingSphere;
}

function tileKey(column: number, row: number): number {
  return (column + 32768) * 65536 + (row + 32768);
}

export class GrassField {
  /** The tiles hang under this entity. Hang it under a parent once. */
  readonly root: Entity;
  private readonly app: AppBase;
  /** The shared clump mesh, made on first use and again after `dispose` (dev remounts). */
  private mesh: Mesh | undefined;
  private readonly material: Material;
  private readonly tiles = new Map<number, GrassTile>();
  private readonly fade = new Float32Array(3);
  private readonly format: VertexFormat;
  /** The drawn terrain chunks by `chunkKey`, refilled when the streamer's version moves. */
  private readonly chunks = new Map<number, TerrainChunk>();
  private chunkVersion = -1;

  constructor(app: AppBase, macro: Texture | undefined) {
    this.app = app;
    const device = app.graphicsDevice;
    this.material = createGrassMaterial(device, macro);
    this.material.setParameter('uGrassFade', this.fade);
    this.format = VertexFormat.getDefaultInstancingFormat(device);
    this.root = new Entity('grass', app);
  }

  /**
   * Shows the tiles around the camera for a preset. `chunks` lists the terrain chunks drawn
   * now; it is read again only when `version` changes. Call once per frame.
   */
  update(
    camera: CameraEntity,
    quality: Quality,
    chunks: () => Iterable<TerrainChunk>,
    version: number,
  ): void {
    if (version !== this.chunkVersion) {
      this.chunkVersion = version;
      this.chunks.clear();
      for (const chunk of chunks()) this.chunks.set(chunkKey(chunk.column, chunk.row), chunk);
    }
    const preset = GRASS_PRESETS[quality];
    const position = camera.getPosition();
    const x = position.x;
    const z = position.z;
    this.fade[0] = preset.radius * FULL_SHARE;
    this.fade[1] = preset.radius;
    this.fade[2] = EDGE_DENSITY;
    this.material.setParameter('uGrassFade', this.fade);
    const near = tilesWithin(x, z, preset.radius);
    const wanted = new Set<number>();
    const started = performance.now();
    for (const tile of near) {
      const key = tileKey(tile.column, tile.row);
      wanted.add(key);
      const held = this.tiles.get(key);
      if (held?.density === preset.density) continue;
      if (performance.now() - started > BUILD_BUDGET_MS) continue;
      const chunkCoord = chunkOfTile(tile.column, tile.row);
      const chunk = this.chunks.get(chunkKey(chunkCoord.column, chunkCoord.row));
      if (chunk === undefined) continue;
      if (held !== undefined) this.drop(key);
      this.tiles.set(key, this.build(tile.column, tile.row, preset.density, chunk));
    }

    // The tiles in view, nearest first, share the preset's cap.
    const frustum = camera.camera?.frustum;
    const visible: { tile: GrassTile; distance: number; clumps: Float32Array }[] = [];
    for (const tile of near) {
      const held = this.tiles.get(tileKey(tile.column, tile.row));
      if (held?.entity === undefined) continue;
      if (frustum?.containsSphere(held.sphere) === 0) {
        held.entity.enabled = false;
        continue;
      }
      visible.push({ tile: held, distance: tile.distance, clumps: held.clumps });
    }
    const counts = planDrawCounts(visible, preset);
    let drawn = 0;
    for (const [index, { tile }] of visible.entries()) {
      const count = counts[index] ?? 0;
      if (tile.instance !== undefined) tile.instance.instancingCount = count;
      if (tile.entity !== undefined) tile.entity.enabled = count > 0;
      drawn += count;
    }
    grassStats.clumps = drawn;
    grassStats.tiles = visible.filter((_, index) => (counts[index] ?? 0) > 0).length;
    grassStats.triangles = drawn * GRASS_CLUMP_TRIANGLES;

    for (const [key, tile] of this.tiles) {
      if (wanted.has(key)) continue;
      if (tile.entity !== undefined) tile.entity.enabled = false;
      const centerX = (tile.column + 0.5) * GRASS_TILE_METERS;
      const centerZ = (tile.row + 0.5) * GRASS_TILE_METERS;
      if (Math.hypot(centerX - x, centerZ - z) > preset.radius + GRASS_TILE_METERS + EVICT_MARGIN) {
        this.drop(key);
      }
    }
  }

  /** Drops every tile; the field builds them again at the next update. */
  dispose(): void {
    for (const key of [...this.tiles.keys()]) this.drop(key);
    grassStats.clumps = 0;
    grassStats.tiles = 0;
    grassStats.triangles = 0;
    const mesh = this.mesh;
    this.mesh = undefined;
    if (mesh !== undefined) {
      mesh.decRefCount();
      if (mesh.refCount === 0) mesh.destroy();
    }
  }

  /**
   * The clump mesh, made when missing. React's development remount disposes the field and then
   * uses it again, so a destroyed mesh (no vertex buffer, no colors) must never be reused.
   */
  private clumpMesh(): Mesh {
    if (this.mesh === undefined) {
      this.mesh = meshFromArrays(this.app.graphicsDevice, clumpGeometry());
      // The field's own hold on the shared clump mesh: a tile's entity takes its mesh down with
      // it when it holds the last reference.
      this.mesh.incRefCount();
    }
    return this.mesh;
  }

  private build(column: number, row: number, density: number, chunk: TerrainChunk): GrassTile {
    const clumps = tileClumps(column, row, density, (px, pz) => chunkGround(chunk, px, pz));
    const count = clumps.length / CLUMP_STRIDE;
    const centerX = (column + 0.5) * GRASS_TILE_METERS;
    const centerZ = (row + 0.5) * GRASS_TILE_METERS;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let index = 0; index < count; index += 1) {
      const y = clumps[index * CLUMP_STRIDE + 1] ?? 0;
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const sphere = new BoundingSphere(
      new Vec3(centerX, count > 0 ? (minY + maxY) / 2 : 0, centerZ),
      Math.hypot(
        GRASS_TILE_METERS / 2,
        GRASS_TILE_METERS / 2,
        count > 0 ? (maxY - minY) / 2 + 1 : 1,
      ),
    );
    if (count === 0) {
      return {
        column,
        row,
        density,
        count,
        clumps,
        entity: undefined,
        instance: undefined,
        buffer: undefined,
        sphere,
      };
    }
    const data = new Float32Array(count * FLOATS);
    for (let index = 0; index < count; index += 1) {
      const at = index * CLUMP_STRIDE;
      const x = clumps[at] ?? 0;
      const y = clumps[at + 1] ?? 0;
      const z = clumps[at + 2] ?? 0;
      const heading = clumps[at + 3] ?? 0;
      const scale = clumps[at + 4] ?? 1;
      const height = clumps[at + 5] ?? 1;
      const rank = clumps[at + 6] ?? 0;
      const { tint } = chunkGround(chunk, x, z);
      const cos = Math.cos(heading) * scale;
      const sin = Math.sin(heading) * scale;
      data.set(
        [cos, 0, -sin, tint[0], 0, scale * height, 0, tint[1], sin, 0, cos, tint[2], x, y, z, rank],
        index * FLOATS,
      );
    }
    const buffer = new VertexBuffer(this.app.graphicsDevice, this.format, count, { data });
    const instance = new MeshInstance(this.clumpMesh(), this.material);
    instance.setInstancing(buffer);
    instance.instancingCount = 0;
    const box = new BoundingBox(
      new Vec3(centerX, (minY + maxY) / 2 + CLUMP_HEIGHT, centerZ),
      new Vec3(
        GRASS_TILE_METERS / 2 + 0.6,
        (maxY - minY) / 2 + CLUMP_HEIGHT * 2,
        GRASS_TILE_METERS / 2 + 0.6,
      ),
    );
    instance.setCustomAabb(box);
    const entity = new Entity(`grass-${column}-${row}`, this.app);
    entity.addComponent('render', {
      meshInstances: [instance],
      castShadows: false,
      receiveShadows: true,
    });
    entity.enabled = false;
    this.root.addChild(entity);
    return { column, row, density, count, clumps, entity, instance, buffer, sphere };
  }

  private drop(key: number): void {
    const tile = this.tiles.get(key);
    if (tile === undefined) return;
    // Destroying the entity destroys its mesh instance, not the shared mesh or the buffer.
    tile.entity?.destroy();
    tile.buffer?.destroy();
    this.tiles.delete(key);
  }
}
