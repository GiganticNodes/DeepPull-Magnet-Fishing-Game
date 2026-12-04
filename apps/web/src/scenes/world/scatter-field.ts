import { Entity, type AppBase, type Material, type Mesh } from 'playcanvas';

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
import { createBandMaterial } from './instancing.ts';

/**
 * The scattered props of the visible chunks as instanced batches (ADR 0003): one batch per
 * distance band of each kind (`systems/terrain/scatter-bands.ts`), each drawing one model, so a
 * prop shows its asset's finest level near the camera, its coarser level farther away, and the
 * placeholder beyond, and only the near bands cast shadows. The endless bands hold every prop of
 * the loaded chunks and are refilled only when chunks come or go; the finite bands are refilled
 * when the camera has moved a few meters. The prop density of the preset thins every kind by the
 * rank each prop carries. A new quality preset rebuilds the batches. A band's distance test
 * also holds in the shadow pass (`instancing.ts`), so a prop outside its band casts no shadow.
 */

/** The models of a kind: its asset's levels when the file exists, and the placeholder. */
export interface KindModel {
  /** The asset's levels, finest first; empty while the kind has no asset file. */
  readonly levels: readonly Mesh[];
  /** The material of the asset's levels. */
  readonly material: Material | undefined;
  /** The placeholder of the kind, and its cheaper far level (trees). */
  readonly placeholder: Mesh;
  readonly placeholderFar: Mesh | undefined;
  readonly placeholderMaterial: Material;
}

/** Trees cast shadows but receive none (their foliage would shade itself in stripes). */
const TREES: ReadonlySet<ScatterKind> = new Set(['broadleaf', 'conifer', 'palm']);

interface BandBatch {
  readonly band: ScatterBand;
  readonly fill: BandFill;
  readonly batch: InstanceBatch;
  readonly material: Material;
}

interface Layer {
  readonly kind: ScatterKind;
  readonly bands: readonly BandBatch[];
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
  if (band === 'far') {
    return {
      mesh: model.placeholderFar ?? model.placeholder,
      material: model.placeholderMaterial,
    };
  }
  return { mesh: model.placeholder, material: model.placeholderMaterial };
}

export class ScatterField {
  /** The batches hang under this entity. Hang it under a parent once. */
  readonly root: Entity;
  private readonly app: AppBase;
  private readonly models: Readonly<Record<ScatterKind, KindModel>>;
  private layers: Layer[] = [];
  private preset: QualityPreset | undefined;
  private builtVersion = -1;
  private builtDensity = -1;
  private nearX = Infinity;
  private nearZ = Infinity;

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

  /** Builds one batch per band of every kind for a preset. */
  private build(preset: QualityPreset): void {
    this.disposeLayers();
    this.layers = SCATTER_KINDS.map((kind) => {
      const model = this.models[kind];
      const kindBands = scatterBands(kind, preset, assetLevelsOf(model));
      const fills = bandFills(kindBands);
      const bands = kindBands.map((band, index): BandBatch => {
        const fill = fills[index] ?? { holdFrom: 0, holdTo: 0, drawFrom: 0, drawTo: 0 };
        const { mesh, material } = modelOf(model, band.model);
        const drawn = createBandMaterial(
          this.app.graphicsDevice,
          material,
          fill.drawFrom,
          fill.drawTo,
        );
        const batch = InstanceBatch.of(this.app, mesh, drawn, {
          cast: band.cast,
          receive: !TREES.has(kind) && band.model !== 'far',
        });
        this.root.addChild(batch.entity);
        return { band, fill, batch, material: drawn };
      });
      return { kind, bands };
    });
    this.preset = preset;
    this.builtVersion = -1;
  }

  /** Refills what changed: everything for new chunks, density, or preset; near bands on a move. */
  update(
    chunks: () => Iterable<TerrainChunk>,
    version: number,
    x: number,
    z: number,
    preset: QualityPreset,
  ): void {
    if (preset !== this.preset) this.build(preset);
    const changed = version !== this.builtVersion || preset.propDensity !== this.builtDensity;
    if (changed) {
      this.fillEndless(chunks(), preset.propDensity);
      this.builtVersion = version;
      this.builtDensity = preset.propDensity;
    }
    if (changed || Math.hypot(x - this.nearX, z - this.nearZ) > BAND_REFRESH_METERS) {
      this.fillFinite(chunks(), x, z, preset.propDensity);
      this.nearX = x;
      this.nearZ = z;
    }
  }

  /** Props drawn now, over every batch, for the frame budget. */
  get instances(): number {
    let total = 0;
    for (const layer of this.layers) for (const { batch } of layer.bands) total += batch.size;
    return total;
  }

  private fillEndless(chunks: Iterable<TerrainChunk>, density: number): void {
    const targets = this.layers.flatMap((layer) =>
      layer.bands
        .filter(({ fill }) => fill.holdTo === Infinity)
        .map(({ batch }) => ({ kind: layer.kind, batch })),
    );
    for (const { batch } of targets) batch.begin();
    for (const chunk of chunks) {
      for (const { kind, batch } of targets) push(batch, chunk.scatter[kind], density, undefined);
    }
    for (const { batch } of targets) batch.end();
  }

  private fillFinite(chunks: Iterable<TerrainChunk>, x: number, z: number, density: number) {
    const targets = this.layers.flatMap((layer) =>
      layer.bands
        .filter(({ fill }) => fill.holdTo !== Infinity)
        .map(({ fill, batch }) => ({ kind: layer.kind, fill, batch })),
    );
    const farthest = Math.max(0, ...targets.map(({ fill }) => fill.holdTo));
    for (const { batch } of targets) batch.begin();
    for (const chunk of chunks) {
      if (chunkDistance(chunk.column, chunk.row, x, z) > farthest) continue;
      for (const { kind, fill, batch } of targets) {
        push(batch, chunk.scatter[kind], density, { x, z, fill });
      }
    }
    for (const { batch } of targets) batch.end();
  }

  private disposeLayers(): void {
    for (const layer of this.layers) {
      for (const { batch, material } of layer.bands) {
        batch.dispose();
        material.destroy();
      }
    }
    this.layers = [];
  }

  /** Removes every batch. The field builds them again at the next update. */
  dispose(): void {
    this.disposeLayers();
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
