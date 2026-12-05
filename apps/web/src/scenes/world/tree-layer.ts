import type { AppBase, Entity, Material, Mesh } from 'playcanvas';

import type { LoadedImpostor } from '../../assets/impostors.ts';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import type { QualityPreset } from '../../systems/quality.ts';
import { shadowCastDistance } from '../../systems/quality.ts';
import { BAND_REFRESH_METERS, fullerForest } from '../../systems/terrain/scatter-bands.ts';
import { SCATTER_STRIDE } from '../../systems/terrain/scatter.ts';
import {
  DOOR_IN,
  DOOR_OUT,
  DOOR_STEADY,
  MODEL,
  PICTURE,
  TreeStates,
  drawsOf,
  fadeProgress,
  treeTierBounds,
  type TreeTier,
  type TreeTierBounds,
} from '../../systems/terrain/tree-tiers.ts';
import { ImpostorBatch } from './impostor/impostor-batch.ts';
import { createImpostorMaterial } from './impostor/impostor-material.ts';
import { createTreeDoorMaterial, writeTreeDoor } from './tree-door.ts';

/**
 * The trees of one kind (bug 52): every tree within the managed radius keeps a tier of its own
 * (`systems/terrain/tree-tiers.ts`: the asset's finest level or its picture, with hysteresis)
 * and dissolves from one to the other over half a second; beyond that radius every tree is its
 * picture, drawn by its distance alone. Four batches, one draw call each where they hold copies:
 *
 * - the finest level within the shadow reach (casting), and beyond it (not casting);
 * - the pictures of the managed trees, with the timed dissolve (`timedFade`);
 * - the pictures of every tree past the managed radius, cut there by distance on the graphics
 *   card, with the far forest's extra trees growing in from where the fog begins
 *   (`fullerForest`).
 *
 * The near batches are refilled whenever a tree changes what it draws (a new tier, a dissolve
 * begun or ended, a tree crossing the managed radius) or the camera moved a few meters (the
 * shadow reach); the far batch when the land, the density, the placed trees, or the preset
 * change. The states live in `TreeStateStore`, kept across presets, so a change of preset
 * dissolves the trees into their new tiers instead of swapping them at once.
 */

/** The tree states of every array of placements, kept while the arrays live. */
export class TreeStateStore {
  private readonly states = new WeakMap<Float32Array, TreeStates>();
  /** Where the camera stood at the last update, kept across presets to tell a jump. */
  lastX = Infinity;
  lastZ = Infinity;

  of(props: Float32Array): TreeStates {
    let states = this.states.get(props);
    if (states === undefined) {
      states = new TreeStates(props.length / SCATTER_STRIDE);
      this.states.set(props, states);
    }
    return states;
  }

  peek(props: Float32Array): TreeStates | undefined {
    return this.states.get(props);
  }

  forget(props: Float32Array): boolean {
    const states = this.states.get(props);
    if (states === undefined) return false;
    this.states.delete(props);
    return states.tier.some((tier) => tier >= 0);
  }
}

/** A distance that settles any tree at `tier` (the development switch of `ScatterField.force`). */
function forcedDistance(tier: TreeTier, bounds: TreeTierBounds): number {
  return tier === MODEL ? 0 : (bounds.nearOut + bounds.managed) / 2;
}

/** A jump of the camera this long in one frame sets every tree at once, without dissolves. */
export const TREE_JUMP_METERS = 30;

/** The breeze phase of a tree: from its rank and place, the same on every client. */
export function treePhase(rank: number, x: number, z: number): number {
  return rank * 97.3 + x * 0.71 + z * 0.37;
}

export interface TreeKindModel {
  /**
   * The asset's levels, finest first (at least one). Only the finest is drawn, the level the
   * pictures are baked from (`tree-tiers.ts` tells why not the coarser).
   */
  readonly levels: readonly Mesh[];
  readonly material: Material;
  readonly impostor: LoadedImpostor;
}

/** What one managed tree draws now, for the development probe. */
export interface TreeShown {
  readonly tier: TreeTier | undefined;
  readonly from: TreeTier | undefined;
  readonly progress: number;
}

export class TreeLayer {
  private readonly modelCast: InstanceBatch | undefined;
  private readonly model: InstanceBatch;
  private readonly near: ImpostorBatch;
  private readonly far: ImpostorBatch;
  private readonly materials: readonly Material[];
  private readonly bounds: TreeTierBounds;
  private readonly cast: number;
  private readonly fuller: ReturnType<typeof fullerForest>;
  private readonly store: TreeStateStore;
  private active = new Set<Float32Array>();
  private filledX = Infinity;
  private filledZ = Infinity;
  private counts = new Map<InstanceBatch, number>();

  constructor(
    app: AppBase,
    kind: string,
    model: TreeKindModel,
    preset: QualityPreset,
    store: TreeStateStore,
    parent: Entity,
  ) {
    const device = app.graphicsDevice;
    const [finest] = model.levels;
    if (finest === undefined) throw new RangeError(`The ${kind} trees have no level.`);
    this.store = store;
    this.bounds = treeTierBounds(preset);
    this.cast = shadowCastDistance(preset);
    this.fuller = fullerForest(preset);
    const fade = this.bounds.fadeSeconds;
    const modelMaterial = createTreeDoorMaterial(device, model.material, fade);
    const nearPictures = createImpostorMaterial(device, model.impostor, { timedFade: fade });
    const farPictures = createImpostorMaterial(device, model.impostor);
    this.materials = [modelMaterial, nearPictures, farPictures];
    // Trees receive no shadows: their foliage would shade itself in stripes.
    const batch = (mesh: Mesh, material: Material, cast: boolean, name: string) => {
      const made = InstanceBatch.of(app, mesh, material, { cast, receive: false, name });
      parent.addChild(made.entity);
      return made;
    };
    this.modelCast =
      this.cast > 0 ? batch(finest, modelMaterial, true, `trees-${kind}:model-cast`) : undefined;
    this.model = batch(finest, modelMaterial, false, `trees-${kind}:model`);
    this.near = new ImpostorBatch(app, nearPictures, `trees-${kind}:near-pictures`);
    this.far = new ImpostorBatch(app, farPictures, `trees-${kind}:far-pictures`, 1024);
    parent.addChild(this.near.entity);
    parent.addChild(this.far.entity);
  }

  /** The bounds of the tiers on this layer's preset. */
  get tierBounds(): TreeTierBounds {
    return this.bounds;
  }

  /** Copies drawn now, over every batch. */
  get instances(): number {
    return (this.modelCast?.size ?? 0) + this.model.size + this.near.size + this.far.size;
  }

  /** The copies of each batch, for the overlay and the probe. */
  get batchSizes(): Readonly<Record<string, number>> {
    return {
      modelCast: this.modelCast?.size ?? 0,
      model: this.model.size,
      nearPictures: this.near.size,
      farPictures: this.far.size,
    };
  }

  /**
   * Fills the far pictures: every tree of `sources` the density keeps (and, past where the fog
   * begins, the far forest's extra trees), cut at the managed radius on the graphics card.
   */
  fillFar(sources: Iterable<Float32Array>, density: number): void {
    const { fuller } = this;
    const most = Math.max(density, fuller.density);
    const far = this.far;
    far.begin();
    for (const props of sources) {
      for (let offset = 0; offset < props.length; offset += SCATTER_STRIDE) {
        const rank = props[offset + 5] ?? 1;
        if (rank >= most) continue;
        const extra = rank >= density;
        const x = props[offset] ?? 0;
        const z = props[offset + 2] ?? 0;
        far.push(
          x,
          props[offset + 1] ?? 0,
          z,
          props[offset + 3] ?? 0,
          props[offset + 4] ?? 1,
          extra ? fuller.from : this.bounds.managed,
          // A width of 0 cuts the copy in exactly at the managed radius; a negative one grows
          // the extra trees in (`impostorReveal`).
          extra ? -fuller.width : 0,
          treePhase(rank, x, z),
        );
      }
    }
    far.end();
  }

  /**
   * Moves every managed tree on for a camera at `(x, z)` at time `now` (seconds, the clock of
   * `setImpostorTime`) and refills the near batches when anything they draw changed (or with
   * `force`: new land, density, or preset). `sources` are the placements that may hold trees
   * within the managed radius. `forced` holds every managed tree at one tier (development).
   */
  update(
    sources: Iterable<Float32Array>,
    x: number,
    z: number,
    now: number,
    density: number,
    force: boolean,
    forced?: TreeTier,
  ): void {
    // A new preset keeps the states, so the trees dissolve into their new tiers; a jump of the
    // camera (and the first frame) sets them at once.
    const { bounds, store } = this;
    const instant = Math.hypot(x - store.lastX, z - store.lastZ) > TREE_JUMP_METERS;
    store.lastX = x;
    store.lastZ = z;
    const reach = bounds.managed;
    const reach2 = reach * reach;
    let dirty = force;
    const seen = new Set<Float32Array>();
    for (const props of sources) {
      seen.add(props);
      const states = store.of(props);
      for (let index = 0; index < states.size; index += 1) {
        const offset = index * SCATTER_STRIDE;
        const dx = (props[offset] ?? 0) - x;
        const dz = (props[offset + 2] ?? 0) - z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= reach2 || (props[offset + 5] ?? 1) >= density) {
          if (states.reset(index)) dirty = true;
          continue;
        }
        const distance = forced === undefined ? Math.sqrt(d2) : forcedDistance(forced, bounds);
        if (states.step(index, distance, now, bounds, instant)) dirty = true;
      }
    }
    // Placements no longer near (a chunk left the radius or unloaded, a source released) forget
    // their trees, so a tree coming back starts from its picture.
    for (const props of this.active) {
      if (!seen.has(props) && store.forget(props)) dirty = true;
    }
    this.active = seen;
    if (dirty || Math.hypot(x - this.filledX, z - this.filledZ) > BAND_REFRESH_METERS) {
      this.fillNear(x, z);
    }
  }

  /** What a managed tree draws now (undefined tier: it is a far picture), for the probe. */
  shown(props: Float32Array, index: number, now: number): TreeShown {
    const states = this.store.peek(props);
    const draw = states === undefined ? undefined : drawsOf(states, index);
    if (draw === undefined) return { tier: undefined, from: undefined, progress: 1 };
    return {
      tier: draw.tier,
      from: draw.from,
      progress:
        draw.from === undefined ? 1 : fadeProgress(now, draw.start, this.bounds.fadeSeconds),
    };
  }

  private fillNear(x: number, z: number): void {
    this.filledX = x;
    this.filledZ = z;
    // The copies the shadow map reaches from wherever the camera moves before the next fill.
    const castReach = this.cast + BAND_REFRESH_METERS;
    const castReach2 = castReach * castReach;
    const models = [this.modelCast, this.model];
    for (const batch of models) batch?.begin();
    this.counts = new Map();
    this.near.begin();
    for (const props of this.active) {
      const states = this.store.peek(props);
      if (states === undefined) continue;
      for (let index = 0; index < states.size; index += 1) {
        const draw = drawsOf(states, index);
        if (draw === undefined) continue;
        const offset = index * SCATTER_STRIDE;
        const tx = props[offset] ?? 0;
        const tz = props[offset + 2] ?? 0;
        const casts = (tx - x) ** 2 + (tz - z) ** 2 <= castReach2;
        const incoming = draw.from === undefined ? DOOR_STEADY : DOOR_IN;
        this.pushTier(draw.tier, incoming, draw.start, props, offset, casts);
        if (draw.from !== undefined) {
          this.pushTier(draw.from, DOOR_OUT, draw.start, props, offset, casts);
        }
      }
    }
    for (const batch of models) batch?.end();
    this.near.end();
  }

  private pushTier(
    tier: TreeTier,
    side: number,
    start: number,
    props: Float32Array,
    offset: number,
    casts: boolean,
  ): void {
    const x = props[offset] ?? 0;
    const y = props[offset + 1] ?? 0;
    const z = props[offset + 2] ?? 0;
    const heading = props[offset + 3] ?? 0;
    const scale = props[offset + 4] ?? 1;
    if (tier === PICTURE) {
      this.near.push(x, y, z, heading, scale, start, side, treePhase(props[offset + 5] ?? 1, x, z));
      return;
    }
    const batch = casts && this.modelCast !== undefined ? this.modelCast : this.model;
    const index = this.counts.get(batch) ?? 0;
    batch.push(x, y, z, heading, scale, scale, scale);
    writeTreeDoor(batch.matrices, index, start, side);
    this.counts.set(batch, index + 1);
  }

  dispose(): void {
    for (const batch of [this.modelCast, this.model]) batch?.dispose();
    this.near.dispose();
    this.far.dispose();
    for (const material of this.materials) material.destroy();
  }
}

/** A tier the development switch holds every managed tree at, by its name in `TIER_NAMES`. */
export type ForcedTreeTier = 'model' | 'picture';

/** The tier of a development switch's name. */
export function forcedTierOf(name: ForcedTreeTier | undefined): TreeTier | undefined {
  if (name === undefined) return undefined;
  return name === 'model' ? MODEL : PICTURE;
}

/** The tiers a layer's batches hold, named for logs. */
export const TIER_NAMES: Readonly<Record<TreeTier, string>> = {
  [MODEL]: 'model',
  [PICTURE]: 'picture',
};
