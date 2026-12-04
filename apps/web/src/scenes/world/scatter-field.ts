import { Entity, type AppBase, type Material, type Mesh } from 'playcanvas';

import type { LoadedImpostor } from '../../assets/impostors.ts';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import type { QualityPreset } from '../../systems/quality.ts';
import { chunkDistance } from '../../systems/terrain/chunks.ts';
import {
  BAND_REFRESH_METERS,
  bandFills,
  fillHolds,
  fullerForest,
  scatterBands,
  type BandFill,
  type BandModel,
  type ScatterBand,
} from '../../systems/terrain/scatter-bands.ts';
import { SCATTER_KINDS, SCATTER_STRIDE, type ScatterKind } from '../../systems/terrain/scatter.ts';
import type { TerrainChunk } from '../../systems/terrain/terrain-chunk.ts';
import { foliageField, plantKindCode } from '../../systems/foliage/foliage-field.ts';
import { SLOT_FOLIAGE } from '../../systems/foliage/foliage-kinds.ts';
import { foliageMaterial, plantShapeOf } from './foliage-bend.ts';
import { createFadeBandMaterial } from './impostor/fade-band.ts';
import { ImpostorBatch } from './impostor/impostor-batch.ts';
import { createImpostorMaterial } from './impostor/impostor-material.ts';
import { createBandMaterial } from './instancing.ts';

/** The source the scattered bushes take in the foliage field. */
const SCATTER_FOLIAGE = 'scatter';

/**
 * The scattered props of the visible chunks as instanced batches (ADR 0003): one batch per
 * distance band of each kind (`systems/terrain/scatter-bands.ts`), each drawing one model, so a
 * prop shows its asset's finest level near the camera, its coarser level farther away, and
 * beyond that a tree its impostor (`impostor/`, crossfading with the near levels) and a bush or
 * a rock its placeholder, and only the near bands cast shadows. The endless bands hold every prop of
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
  /** The placeholder of the kind, drawn only while it has no asset file. */
  readonly placeholder: Mesh;
  readonly placeholderMaterial: Material;
  /** The baked impostor of a tree kind, once loaded; undefined for other kinds. */
  readonly impostor: LoadedImpostor | undefined;
}

/** Trees cast shadows but receive none (their foliage would shade itself in stripes). */
const TREES: ReadonlySet<ScatterKind> = new Set(['broadleaf', 'conifer', 'palm']);

interface BandBatch {
  readonly band: ScatterBand;
  readonly fill: BandFill;
  readonly batch: InstanceBatch | ImpostorBatch;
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
      const levels = assetLevelsOf(model);
      const kindBands = scatterBands(kind, preset, levels, model.impostor !== undefined);
      const fills = bandFills(kindBands);
      const bands = kindBands.map((band, index): BandBatch => {
        const fill = fills[index] ?? { holdFrom: 0, holdTo: 0, drawFrom: 0, drawTo: 0 };
        if (band.model === 'impostor' && model.impostor !== undefined) {
          const pictures = createImpostorMaterial(this.app.graphicsDevice, model.impostor);
          const far = new ImpostorBatch(this.app, pictures, `impostors-${kind}`);
          this.root.addChild(far.entity);
          return { band, fill, batch: far, material: pictures };
        }
        const { mesh, material } = modelOf(model, band.model);
        // Bushes bend away from what pushes through them (`foliage-bend.ts`).
        const device = this.app.graphicsDevice;
        const plant =
          kind === 'bush'
            ? foliageMaterial(device, material, SLOT_FOLIAGE.bush, plantShapeOf(mesh.aabb))
            : material;
        // The near levels of a tree fade out where its impostor fades in.
        const drawn =
          fill.fade === undefined
            ? createBandMaterial(device, plant, fill.drawFrom, fill.drawTo)
            : createFadeBandMaterial(
                device,
                plant,
                fill.drawFrom,
                fill.drawTo,
                fill.fade.from,
                fill.fade.width,
              );
        const batch = InstanceBatch.of(this.app, mesh, drawn, {
          cast: band.cast,
          receive: !TREES.has(kind),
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
      this.registerBushes(chunks(), preset.propDensity);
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
        .map(({ fill, batch }) => ({ kind: layer.kind, fill, batch })),
    );
    const fuller = this.preset === undefined ? undefined : fullerForest(this.preset);
    for (const { batch } of targets) batch.begin();
    for (const chunk of chunks) {
      for (const { kind, fill, batch } of targets) {
        if (batch instanceof ImpostorBatch) {
          pushImpostors(batch, chunk.scatter[kind], density, fill, fuller);
        } else {
          push(batch, chunk.scatter[kind], density, undefined);
        }
      }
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
        if (!(batch instanceof InstanceBatch)) continue;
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

/**
 * Pushes the far trees of one array to their impostors: the props that pass the density fade in
 * over the crossfade with the near levels, and beyond `fuller.from` the props up to the fuller
 * density grow in over their own band (`fullerForest`; a negative width, `impostorReveal`).
 */
function pushImpostors(
  batch: ImpostorBatch,
  props: Float32Array,
  density: number,
  fill: BandFill,
  fuller: ReturnType<typeof fullerForest> | undefined,
): void {
  const crossfade = fill.fade ?? { from: fill.drawFrom, width: 0 };
  const most = Math.max(density, fuller?.density ?? density);
  for (let offset = 0; offset < props.length; offset += SCATTER_STRIDE) {
    const rank = props[offset + 5] ?? 1;
    if (rank >= most) continue;
    const extra = rank >= density && fuller !== undefined;
    const scale = props[offset + 4] ?? 1;
    batch.push(
      props[offset] ?? 0,
      props[offset + 1] ?? 0,
      props[offset + 2] ?? 0,
      props[offset + 3] ?? 0,
      scale,
      extra ? fuller.from : crossfade.from,
      extra ? -fuller.width : crossfade.width,
      // A breeze phase of its own, from the rank every client draws alike.
      rank * 97.3,
    );
  }
}
