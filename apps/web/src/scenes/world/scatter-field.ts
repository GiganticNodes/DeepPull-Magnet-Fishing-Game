import { Entity, type AppBase, type Material, type Mesh } from 'playcanvas';

import type { LoadedImpostor } from '../../assets/impostors.ts';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import type { QualityPreset } from '../../systems/quality.ts';
import { chunkDistance } from '../../systems/terrain/chunks.ts';
import {
  BAND_REFRESH_METERS,
  bandFills,
  fillHolds,
  scatterBands,
  type BandFill,
  type BandModel,
  type ScatterBand,
} from '../../systems/terrain/scatter-bands.ts';
import { SCATTER_KINDS, SCATTER_STRIDE, type ScatterKind } from '../../systems/terrain/scatter.ts';
import type { TerrainChunk } from '../../systems/terrain/terrain-chunk.ts';
import {
  placedTrees,
  placedTreesVersion,
  type TreeKind,
} from '../../systems/terrain/tree-sources.ts';
import { foliageField, plantKindCode } from '../../systems/foliage/foliage-field.ts';
import { SLOT_FOLIAGE } from '../../systems/foliage/foliage-kinds.ts';
import { foliageMaterial, plantShapeOf } from './foliage-bend.ts';
import { createBandMaterial } from './instancing.ts';
import {
  TIER_NAMES,
  TreeLayer,
  TreeStateStore,
  forcedTierOf,
  type ForcedTreeTier,
} from './tree-layer.ts';
import type { ProbedTree } from './tree-probe.ts';

/** The source the scattered bushes take in the foliage field. */
const SCATTER_FOLIAGE = 'scatter';

/**
 * The scattered props of the visible chunks as instanced batches (ADR 0003).
 *
 * Trees with their asset and impostor loaded are drawn by a `TreeLayer` per kind
 * (`tree-layer.ts`, bug 52): each tree near the camera keeps a tier of its own (finest level,
 * coarser level, or picture) with hysteresis and dissolves from one to the next over half a
 * second; farther out every tree is its picture. The roadside lots' and the lake locations'
 * trees of the same kinds join them (`systems/terrain/tree-sources.ts`), so a species looks and
 * changes the same wherever it stands.
 *
 * Bushes and rocks (and trees until their files load) are drawn in distance bands
 * (`systems/terrain/scatter-bands.ts`), each band one batch of one model: the asset's finest
 * level near the camera, its coarser level farther away, beyond that the placeholder, and only
 * the near bands cast shadows. The endless bands hold every prop of the loaded chunks and are
 * refilled only when chunks come or go; the finite bands are refilled when the camera has moved
 * a few meters. A band's distance test also holds in the shadow pass (`instancing.ts`).
 *
 * The prop density of the preset thins every kind by the rank each prop carries. A new quality
 * preset rebuilds the batches; the trees keep their states and dissolve into their new tiers.
 */

/** The models of a kind: its asset's levels when the file exists, and the placeholder. */
export interface KindModel {
  /** The asset's levels, finest first; empty while the kind has no asset file. */
  readonly levels: readonly Mesh[];
  /** The material of the asset's levels. */
  readonly material: Material | undefined;
  /** The placeholder of the kind, drawn only while it has no asset file. */
  readonly placeholder: Mesh;
  readonly placeholderMaterial: Material;
  /** The baked impostor of a tree kind, once loaded; undefined for other kinds. */
  readonly impostor: LoadedImpostor | undefined;
}

/** Trees cast shadows but receive none (their foliage would shade itself in stripes). */
const TREES: ReadonlySet<ScatterKind> = new Set(['broadleaf', 'conifer', 'palm']);

function isTree(kind: ScatterKind): kind is TreeKind {
  return TREES.has(kind);
}

interface BandBatch {
  readonly band: ScatterBand;
  readonly fill: BandFill;
  readonly batch: InstanceBatch;
  readonly material: Material;
}

interface Layer {
  readonly kind: ScatterKind;
  readonly bands: readonly BandBatch[];
  /** The tree layer of a tree kind with its asset and impostor; then `bands` is empty. */
  readonly trees: TreeLayer | undefined;
}

/** How many levels of an asset the bands may use. */
function assetLevelsOf(model: KindModel): number {
  return model.material === undefined ? 0 : model.levels.length;
}

/** The mesh and material a band draws. */
function modelOf(
  model: KindModel,
  band: BandModel,
): { readonly mesh: Mesh; readonly material: Material } {
  const [finest, coarser] = model.levels;
  if (model.material !== undefined && finest !== undefined) {
    if (band === 'fine') return { mesh: finest, material: model.material };
    if (band === 'coarse') return { mesh: coarser ?? finest, material: model.material };
  }
  return { mesh: model.placeholder, material: model.placeholderMaterial };
}

export class ScatterField {
  /** The batches hang under this entity. Hang it under a parent once. */
  readonly root: Entity;
  private readonly app: AppBase;
  private readonly models: Readonly<Record<ScatterKind, KindModel>>;
  private readonly treeStates = new Map<ScatterKind, TreeStateStore>();
  private layers: Layer[] = [];
  private preset: QualityPreset | undefined;
  private builtVersion = -1;
  private builtDensity = -1;
  private builtPlaced = -1;
  private nearX = Infinity;
  private nearZ = Infinity;
  private chunksOf: (() => Iterable<TerrainChunk>) | undefined;
  private now = 0;
  /** A development switch: every managed tree drawn at one tier (`window.deepPullTrees`). */
  private forced: ForcedTreeTier | undefined;

  constructor(app: AppBase, models: Readonly<Record<ScatterKind, KindModel>>) {
    this.app = app;
    this.root = new Entity('scatter', app);
    this.models = models;
  }

  /** The bands of every kind on the preset the field draws now, for tests and the overlay. */
  get bands(): Readonly<Record<ScatterKind, readonly ScatterBand[]>> {
    const bands: Partial<Record<ScatterKind, readonly ScatterBand[]>> = {};
    for (const layer of this.layers) bands[layer.kind] = layer.bands.map(({ band }) => band);
    return bands as Readonly<Record<ScatterKind, readonly ScatterBand[]>>;
  }

  private statesOf(kind: ScatterKind): TreeStateStore {
    let store = this.treeStates.get(kind);
    if (store === undefined) {
      store = new TreeStateStore();
      this.treeStates.set(kind, store);
    }
    return store;
  }

  /** Builds the batches of every kind for a preset. */
  private build(preset: QualityPreset): void {
    this.disposeLayers();
    const device = this.app.graphicsDevice;
    this.layers = SCATTER_KINDS.map((kind): Layer => {
      const model = this.models[kind];
      const levels = assetLevelsOf(model);
      if (
        isTree(kind) &&
        model.impostor !== undefined &&
        model.material !== undefined &&
        levels > 0
      ) {
        const trees = new TreeLayer(
          this.app,
          kind,
          { levels: model.levels, material: model.material, impostor: model.impostor },
          preset,
          this.statesOf(kind),
          this.root,
        );
        return { kind, bands: [], trees };
      }
      const kindBands = scatterBands(kind, preset, levels);
      const fills = bandFills(kindBands);
      const bands = kindBands.map((band, index): BandBatch => {
        const fill = fills[index] ?? { holdFrom: 0, holdTo: 0, drawFrom: 0, drawTo: 0 };
        const { mesh, material } = modelOf(model, band.model);
        // Bushes bend away from what pushes through them (`foliage-bend.ts`).
        const plant =
          kind === 'bush'
            ? foliageMaterial(device, material, SLOT_FOLIAGE.bush, plantShapeOf(mesh.aabb))
            : material;
        const drawn = createBandMaterial(device, plant, fill.drawFrom, fill.drawTo);
        const batch = InstanceBatch.of(this.app, mesh, drawn, {
          cast: band.cast,
          receive: !TREES.has(kind),
        });
        this.root.addChild(batch.entity);
        return { band, fill, batch, material: drawn };
      });
      return { kind, bands, trees: undefined };
    });
    this.preset = preset;
    this.builtVersion = -1;
  }

  /**
   * Refills what changed: everything for new chunks, density, placed trees, or preset; near
   * bands on a move; the trees every frame (`TreeLayer.update`). `now` is the clock of
   * `setImpostorTime`, in seconds.
   */
  update(
    chunks: () => Iterable<TerrainChunk>,
    version: number,
    x: number,
    z: number,
    preset: QualityPreset,
    now = this.now,
  ): void {
    const rebuilt = preset !== this.preset;
    if (rebuilt) this.build(preset);
    this.chunksOf = chunks;
    this.now = now;
    const placed = placedTreesVersion();
    const changed =
      version !== this.builtVersion ||
      preset.propDensity !== this.builtDensity ||
      placed !== this.builtPlaced;
    if (changed) {
      this.fillEndless(chunks(), preset.propDensity);
      this.registerBushes(chunks(), preset.propDensity);
      this.builtVersion = version;
      this.builtDensity = preset.propDensity;
      this.builtPlaced = placed;
    }
    if (changed || Math.hypot(x - this.nearX, z - this.nearZ) > BAND_REFRESH_METERS) {
      this.fillFinite(chunks(), x, z, preset.propDensity);
      this.nearX = x;
      this.nearZ = z;
    }
    for (const layer of this.layers) {
      const { trees } = layer;
      if (trees === undefined) continue;
      const reach = trees.tierBounds.managed;
      const near: Float32Array[] = [];
      for (const chunk of chunks()) {
        if (chunkDistance(chunk.column, chunk.row, x, z) <= reach)
          near.push(chunk.scatter[layer.kind]);
      }
      near.push(...placedTrees(layer.kind as TreeKind));
      trees.update(
        near,
        x,
        z,
        now,
        preset.propDensity,
        changed || rebuilt,
        forcedTierOf(this.forced),
      );
    }
  }

  /** Development: draws every managed tree at one tier, or lets them choose again. */
  force(tier: ForcedTreeTier | undefined): void {
    this.forced = tier;
  }

  /**
   * The `count` trees nearest `(x, z)` (the loaded chunks' that the density keeps, and the
   * placed ones), and what each draws for the camera at `(cameraX, cameraZ)`: for the
   * development probe (`tree-probe.ts`), read only.
   */
  treesNear(x: number, z: number, count: number, cameraX: number, cameraZ: number): ProbedTree[] {
    const chunks = this.chunksOf?.();
    const preset = this.preset;
    if (chunks === undefined || preset === undefined) return [];
    const found: { kind: ScatterKind; offset: number; props: Float32Array; d: number }[] = [];
    const density = preset.propDensity;
    const consider = (kind: ScatterKind, props: Float32Array) => {
      for (let offset = 0; offset < props.length; offset += SCATTER_STRIDE) {
        if ((props[offset + 5] ?? 1) >= density) continue;
        const d = Math.hypot((props[offset] ?? 0) - x, (props[offset + 2] ?? 0) - z);
        found.push({ kind, offset, props, d });
      }
    };
    for (const chunk of chunks) for (const kind of TREES) consider(kind, chunk.scatter[kind]);
    for (const kind of TREES)
      for (const props of placedTrees(kind as TreeKind)) consider(kind, props);
    found.sort((a, b) => a.d - b.d);
    return found.slice(0, count).map(({ kind, offset, props }) => {
      const px = props[offset] ?? 0;
      const pz = props[offset + 2] ?? 0;
      const distance = Math.hypot(px - cameraX, pz - cameraZ);
      const layer = this.layers.find((entry) => entry.kind === kind);
      const drawn: { model: string; share: number }[] = [];
      if (layer?.trees !== undefined) {
        const shown = layer.trees.shown(props, offset / SCATTER_STRIDE, this.now);
        if (shown.tier === undefined) drawn.push({ model: 'far picture', share: 1 });
        else {
          drawn.push({ model: TIER_NAMES[shown.tier], share: shown.progress });
          if (shown.from !== undefined) {
            drawn.push({ model: TIER_NAMES[shown.from], share: 1 - shown.progress });
          }
        }
      } else {
        const held = Math.hypot(px - this.nearX, pz - this.nearZ);
        const bands = (layer?.bands ?? [])
          .filter(({ fill }) => fill.holdTo === Infinity || fillHolds(fill, held))
          .filter(({ fill }) => distance >= fill.drawFrom && distance < fill.drawTo)
          .map(({ band }) => ({ model: band.model, share: 1 }));
        drawn.push(...bands);
      }
      return {
        kind,
        x: px,
        y: props[offset + 1] ?? 0,
        z: pz,
        heading: props[offset + 3] ?? 0,
        scale: props[offset + 4] ?? 1,
        distance: Math.round(distance * 100) / 100,
        drawn,
      };
    });
  }

  /** The impostor of a kind, when loaded. */
  impostorOf(kind: string): LoadedImpostor | undefined {
    return (this.models as Readonly<Record<string, KindModel | undefined>>)[kind]?.impostor;
  }

  /** The copies of each tree layer's batches, for the probe. */
  get treeBatches(): Readonly<Record<string, Readonly<Record<string, number>>>> {
    const out: Record<string, Readonly<Record<string, number>>> = {};
    for (const layer of this.layers) if (layer.trees) out[layer.kind] = layer.trees.batchSizes;
    return out;
  }

  /** Props drawn now, over every batch, for the frame budget. */
  get instances(): number {
    let total = 0;
    for (const layer of this.layers) {
      for (const { batch } of layer.bands) total += batch.size;
      total += layer.trees?.instances ?? 0;
    }
    return total;
  }

  /** The placements of a kind in a chunk, and the placed trees of a tree kind. */
  private sourcesOf(kind: ScatterKind, chunks: Iterable<TerrainChunk>): Float32Array[] {
    const sources: Float32Array[] = [];
    for (const chunk of chunks) sources.push(chunk.scatter[kind]);
    if (isTree(kind)) sources.push(...placedTrees(kind));
    return sources;
  }

  private fillEndless(chunks: Iterable<TerrainChunk>, density: number): void {
    const loaded = [...chunks];
    for (const layer of this.layers) {
      const sources = this.sourcesOf(layer.kind, loaded);
      layer.trees?.fillFar(sources, density);
      for (const { fill, batch } of layer.bands) {
        if (fill.holdTo !== Infinity) continue;
        batch.begin();
        for (const props of sources) push(batch, props, density, undefined);
        batch.end();
      }
    }
  }

  private fillFinite(chunks: Iterable<TerrainChunk>, x: number, z: number, density: number) {
    const targets = this.layers.flatMap((layer) =>
      layer.bands
        .filter(({ fill }) => fill.holdTo !== Infinity)
        .map(({ fill, batch }) => ({ kind: layer.kind, fill, batch })),
    );
    if (targets.length === 0) return;
    const farthest = Math.max(0, ...targets.map(({ fill }) => fill.holdTo));
    for (const { batch } of targets) batch.begin();
    for (const chunk of chunks) {
      if (chunkDistance(chunk.column, chunk.row, x, z) > farthest) continue;
      for (const { kind, fill, batch } of targets) {
        push(batch, chunk.scatter[kind], density, { x, z, fill });
      }
    }
    // The placed trees of a kind still drawn in bands (its files not loaded yet).
    for (const { kind, fill, batch } of targets) {
      if (!isTree(kind)) continue;
      for (const props of placedTrees(kind)) push(batch, props, density, { x, z, fill });
    }
    for (const { batch } of targets) batch.end();
  }

  private disposeLayers(): void {
    for (const layer of this.layers) {
      for (const { batch, material } of layer.bands) {
        batch.dispose();
        material.destroy();
      }
      layer.trees?.dispose();
    }
    this.layers = [];
  }

  /**
   * Hands the bushes of the loaded chunks that pass the density to the walk, the vehicle, and
   * the leaf bursts (`systems/foliage/foliage-field.ts`).
   */
  private registerBushes(chunks: Iterable<TerrainChunk>, density: number): void {
    const model = this.models.bush;
    const box = (model.levels[0] ?? model.placeholder).aabb;
    const radius = Math.max(box.halfExtents.x, box.halfExtents.z);
    const height = box.halfExtents.y * 2;
    const plants: number[] = [];
    for (const chunk of chunks) {
      const props = chunk.scatter.bush;
      for (let offset = 0; offset < props.length; offset += SCATTER_STRIDE) {
        if ((props[offset + 5] ?? 1) >= density) continue;
        const scale = props[offset + 4] ?? 1;
        plants.push(
          props[offset] ?? 0,
          props[offset + 1] ?? 0,
          props[offset + 2] ?? 0,
          radius * scale,
          height * scale,
          plantKindCode(SLOT_FOLIAGE.bush),
        );
      }
    }
    foliageField.set(SCATTER_FOLIAGE, Float32Array.from(plants));
  }

  /** Removes every batch. The field builds them again at the next update. */
  dispose(): void {
    this.disposeLayers();
    foliageField.clear(SCATTER_FOLIAGE);
    this.preset = undefined;
  }
}

/** Pushes the props of one array that pass the density, and the band when one is given. */
function push(
  batch: InstanceBatch,
  props: Float32Array,
  density: number,
  within: { readonly x: number; readonly z: number; readonly fill: BandFill } | undefined,
): void {
  for (let offset = 0; offset < props.length; offset += SCATTER_STRIDE) {
    const rank = props[offset + 5] ?? 1;
    if (rank >= density) continue;
    const x = props[offset] ?? 0;
    const z = props[offset + 2] ?? 0;
    if (within !== undefined && !fillHolds(within.fill, Math.hypot(x - within.x, z - within.z))) {
      continue;
    }
    const scale = props[offset + 4] ?? 1;
    batch.push(x, props[offset + 1] ?? 0, z, props[offset + 3] ?? 0, scale, scale, scale);
  }
}
