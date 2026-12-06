import {
  Color,
  StandardMaterial,
  type Entity,
  type GraphNode,
  type Material,
  type MeshInstance,
  type Texture,
} from 'playcanvas';

import type { LoadedTextureSet } from './cosmetic-texture-cache.ts';

/**
 * Swaps the texture set of one placed pipeline model for a cosmetic set made on the same UVs
 * (PRD 8.18). Every pipeline model draws with one hero material (two on a vehicle with glass:
 * opaque and blended, and the blended one split into passes by `splitBlendPasses`), all sampling
 * one albedo, one normal map, and one packed ORM map. The swap maps those textures to the
 * cosmetic ones on per placement copies of the materials, so other placements of the same model
 * keep their look, and `dispose` puts the model's own materials back.
 */

/** The texture slots of a `StandardMaterial` a glTF material can fill. */
const MAP_SLOTS = [
  'diffuseMap',
  'opacityMap',
  'normalMap',
  'aoMap',
  'glossMap',
  'metalnessMap',
  'specularityFactorMap',
  'emissiveMap',
] as const;

type MapSlot = (typeof MAP_SLOTS)[number];

/** Glow of a skin with an emissive map, as a multiple of its texels. */
export const SKIN_GLOW_INTENSITY = 1.5;

/** True when `node` or one of its parents up to `root` matches `skip`. */
function skipped(node: GraphNode, root: GraphNode, skip: (node: GraphNode) => boolean): boolean {
  for (let at: GraphNode | null = node; at !== null && at !== root.parent; at = at.parent) {
    if (skip(at)) return true;
  }
  return false;
}

/** The mesh instances of a placed model that a swap may touch. */
function instancesOf(root: Entity, skip: (node: GraphNode) => boolean): MeshInstance[] {
  const instances: MeshInstance[] = [];
  for (const render of root.findComponents('render')) {
    if (skipped(render.entity, root, skip)) continue;
    instances.push(...render.meshInstances);
  }
  return instances;
}

/**
 * The model's own maps and the cosmetic map for each, read from its hero material (the first
 * standard material with an albedo). Undefined for a model without one.
 */
export function textureRemap(
  root: Entity,
  set: LoadedTextureSet,
  skip: (node: GraphNode) => boolean = () => false,
): Map<Texture, Texture> | undefined {
  const hero = instancesOf(root, skip)
    .map((instance) => instance.material)
    .find(
      (material): material is StandardMaterial =>
        material instanceof StandardMaterial && material.diffuseMap !== null,
    );
  if (hero?.diffuseMap === null || hero === undefined) return undefined;
  const remap = new Map<Texture, Texture>();
  const add = (from: Texture | null, to: Texture) => {
    if (from !== null && !remap.has(from)) remap.set(from, to);
  };
  add(hero.diffuseMap, set.albedo);
  add(hero.normalMap, set.normal);
  add(hero.aoMap, set.orm);
  add(hero.glossMap, set.orm);
  add(hero.metalnessMap, set.orm);
  return remap;
}

export interface MaterialSwapOptions {
  /** Nodes left as they are with everything under them (a vehicle's lamps keep their glow). */
  readonly skip?: (node: GraphNode) => boolean;
  /** A glow map for every swapped material (a lit skin). */
  readonly emissive?: Texture | undefined;
}

/** One swap on one placed model; `dispose` restores the model. */
export class MaterialSwap {
  private readonly changed: { instance: MeshInstance; material: Material }[] = [];
  private readonly copies: StandardMaterial[] = [];

  constructor(root: Entity, remap: ReadonlyMap<Texture, Texture>, options: MaterialSwapOptions) {
    const copyOf = new Map<Material, StandardMaterial>();
    for (const instance of instancesOf(root, options.skip ?? (() => false))) {
      const source = instance.material;
      if (!(source instanceof StandardMaterial)) continue;
      if (!MAP_SLOTS.some((slot) => remapped(source, slot, remap) !== undefined)) continue;
      let copy = copyOf.get(source);
      if (copy === undefined) {
        copy = source.clone();
        copy.name = `${source.name}+cosmetic`;
        for (const slot of MAP_SLOTS) {
          const next = remapped(source, slot, remap);
          if (next !== undefined) copy[slot] = next;
        }
        if (options.emissive !== undefined) {
          copy.emissiveMap = options.emissive;
          copy.emissive = Color.WHITE;
          copy.emissiveIntensity = SKIN_GLOW_INTENSITY;
        }
        copy.update();
        copyOf.set(source, copy);
        this.copies.push(copy);
      }
      this.changed.push({ instance, material: source });
      instance.material = copy;
    }
  }

  /** How many mesh instances the swap changed. */
  get count(): number {
    return this.changed.length;
  }

  dispose(): void {
    for (const { instance, material } of this.changed) instance.material = material;
    this.changed.length = 0;
    for (const copy of this.copies) copy.destroy();
    this.copies.length = 0;
  }
}

function remapped(
  material: StandardMaterial,
  slot: MapSlot,
  remap: ReadonlyMap<Texture, Texture>,
): Texture | undefined {
  const current = material[slot];
  return current === null ? undefined : remap.get(current);
}
