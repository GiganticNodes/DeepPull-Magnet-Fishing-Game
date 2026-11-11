import { Group, type BufferGeometry, type Material } from 'three';

import type { QualityPreset } from '../../systems/quality.ts';
import { chunkDistance } from '../../systems/terrain/chunks.ts';
import { SCATTER_KINDS, SCATTER_STRIDE, type ScatterKind } from '../../systems/terrain/scatter.ts';
import type { TerrainChunk } from '../../systems/terrain/terrain-chunk.ts';
import { InstanceBatch, createLodMaterial, type LodMaterial } from './instancing.ts';

/**
 * The scattered props of the visible chunks as a few instanced batches (ADR 0003). Trees have
 * two levels: the near batch holds the trees close to the camera and draws those within the
 * first LOD distance of the preset, the far batch holds every tree and draws the rest, so the
 * far batch is refilled only when chunks come or go. Bushes and small rocks are drawn up to the
 * second LOD distance; large rocks as far as the land is loaded. The prop density of the preset
 * thins every kind by the rank each prop carries.
 */

/** How the field draws a kind. */
type KindMode = 'lod' | 'small' | 'all';

const MODES: Readonly<Record<ScatterKind, KindMode>> = {
  broadleaf: 'lod',
  conifer: 'lod',
  palm: 'lod',
  bush: 'small',
  rockSmall: 'small',
  rockLarge: 'all',
};

/** The near batches hold props up to this far past their distance, so they refill rarely. */
const NEAR_MARGIN_METERS = 24;
/** The near batches refill when the camera has moved this far. */
const NEAR_REFRESH_METERS = 10;

/** The model of a kind: its geometries and the material they were made for. */
export interface KindModel {
  readonly near: BufferGeometry;
  readonly far?: BufferGeometry | undefined;
  readonly material: Material;
}

interface Layer {
  readonly kind: ScatterKind;
  readonly mode: KindMode;
  readonly near: InstanceBatch;
  readonly far: InstanceBatch | undefined;
  readonly materials: readonly LodMaterial[];
}

export class ScatterField {
  readonly group = new Group();
  private readonly layers: Layer[];
  private builtVersion = -1;
  private builtDensity = -1;
  private nearX = Infinity;
  private nearZ = Infinity;

  constructor(models: Readonly<Record<ScatterKind, KindModel>>) {
    this.group.name = 'scatter';
    this.layers = SCATTER_KINDS.map((kind) => {
      const model = models[kind];
      const mode = MODES[kind];
      if (mode === 'all') {
        const near = new InstanceBatch(model.near, model.material, { cast: true, receive: true });
        this.group.add(near.group);
        return { kind, mode, near, far: undefined, materials: [] };
      }
      const nearMaterial = createLodMaterial(model.material, 'near', 1);
      const near = new InstanceBatch(model.near, nearMaterial.material, {
        cast: true,
        receive: mode === 'small',
      });
      this.group.add(near.group);
      if (mode === 'small' || model.far === undefined) {
        return { kind, mode, near, far: undefined, materials: [nearMaterial] };
      }
      const farMaterial = createLodMaterial(model.material, 'far', 1);
      const far = new InstanceBatch(model.far, farMaterial.material, {
        cast: false,
        receive: false,
      });
      this.group.add(far.group);
      return { kind, mode, near, far, materials: [nearMaterial, farMaterial] };
    });
  }

  /** Refills what changed: everything when chunks or density changed, the near props on a move. */
  update(
    chunks: () => Iterable<TerrainChunk>,
    version: number,
    x: number,
    z: number,
    preset: QualityPreset,
  ): void {
    const [lod, small] = preset.lodDistances;
    for (const layer of this.layers) {
      for (const material of layer.materials)
        material.split.value = layer.mode === 'lod' ? lod : small;
    }
    const changed = version !== this.builtVersion || preset.propDensity !== this.builtDensity;
    if (changed) {
      this.fillFar(chunks(), preset.propDensity);
      this.builtVersion = version;
      this.builtDensity = preset.propDensity;
    }
    if (changed || Math.hypot(x - this.nearX, z - this.nearZ) > NEAR_REFRESH_METERS) {
      this.fillNear(chunks(), x, z, preset);
      this.nearX = x;
      this.nearZ = z;
    }
  }

  /** Props drawn now, per batch, for the frame budget. */
  get instances(): number {
    let total = 0;
    for (const layer of this.layers) total += layer.near.size + (layer.far?.size ?? 0);
    return total;
  }

  private fillFar(chunks: Iterable<TerrainChunk>, density: number): void {
    const targets = this.layers.flatMap((layer) => {
      const batch = layer.mode === 'all' ? layer.near : layer.far;
      return batch === undefined ? [] : [{ kind: layer.kind, batch }];
    });
    for (const { batch } of targets) batch.begin();
    for (const chunk of chunks) {
      for (const { kind, batch } of targets) push(batch, chunk.scatter[kind], density, undefined);
    }
    for (const { batch } of targets) batch.end();
  }

  private fillNear(chunks: Iterable<TerrainChunk>, x: number, z: number, preset: QualityPreset) {
    const targets = this.layers.filter((layer) => layer.mode !== 'all');
    const reachOf = (layer: Layer) =>
      (layer.mode === 'lod' ? preset.lodDistances[0] : preset.lodDistances[1]) + NEAR_MARGIN_METERS;
    const farthest = Math.max(...targets.map(reachOf));
    for (const layer of targets) layer.near.begin();
    for (const chunk of chunks) {
      const distance = chunkDistance(chunk.column, chunk.row, x, z);
      if (distance > farthest) continue;
      for (const layer of targets) {
        const reach = reachOf(layer);
        if (distance > reach) continue;
        push(layer.near, chunk.scatter[layer.kind], preset.propDensity, { x, z, reach });
      }
    }
    for (const layer of targets) layer.near.end();
  }

  dispose(): void {
    for (const layer of this.layers) {
      layer.near.dispose();
      layer.far?.dispose();
      for (const material of layer.materials) material.material.dispose();
    }
  }
}

/** Pushes the props of one array that pass the density, and the reach when one is given. */
function push(
  batch: InstanceBatch,
  props: Float32Array,
  density: number,
  within: { readonly x: number; readonly z: number; readonly reach: number } | undefined,
): void {
  const reachSquared = within === undefined ? Infinity : within.reach * within.reach;
  for (let offset = 0; offset < props.length; offset += SCATTER_STRIDE) {
    const rank = props[offset + 5] ?? 1;
    if (rank >= density) continue;
    const x = props[offset] ?? 0;
    const z = props[offset + 2] ?? 0;
    if (within !== undefined) {
      const dx = x - within.x;
      const dz = z - within.z;
      if (dx * dx + dz * dz > reachSquared) continue;
    }
    const scale = props[offset + 4] ?? 1;
    batch.push(x, props[offset + 1] ?? 0, z, props[offset + 3] ?? 0, scale, scale, scale);
  }
}
