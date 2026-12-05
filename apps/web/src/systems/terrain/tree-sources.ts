import { SCATTER_STRIDE, type ScatterKind } from './scatter.ts';

/**
 * The trees placed outside the region scatter that the scatter field draws with its own trees
 * (bug 52): the roadside lots' garden trees and the trees of a mounted lake location. They take
 * the same tiers, pictures, and dissolves as the scattered trees (`tree-tiers.ts`), so a tree of
 * one species looks and changes the same wherever it stands. Each source registers its trees of
 * one kind as placements in the scatter layout (`SCATTER_STRIDE` numbers: x, y, z, heading,
 * scale, rank; rank 0 keeps them at every prop density) and releases them when it goes away.
 */

/** The kinds a placed tree can be: the scattered tree kinds. */
export type TreeKind = Extract<ScatterKind, 'broadleaf' | 'conifer' | 'palm'>;

export const TREE_KINDS: readonly TreeKind[] = ['broadleaf', 'conifer', 'palm'];

/** The tree kind a model slot draws, or undefined for any other model. */
export function treeKindOfSlot(slot: string): TreeKind | undefined {
  switch (slot) {
    case 'tree-broadleaf':
      return 'broadleaf';
    case 'tree-conifer':
      return 'conifer';
    case 'tree-palm':
      return 'palm';
    default:
      return undefined;
  }
}

export interface PlacedTree {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Turn about +Y, radians, as `InstanceBatch.push` reads it. */
  readonly heading: number;
  readonly scale: number;
}

/** The placements of some trees in the scatter layout, rank 0. */
export function treePlacements(trees: readonly PlacedTree[]): Float32Array {
  const out = new Float32Array(trees.length * SCATTER_STRIDE);
  for (const [index, tree] of trees.entries()) {
    const at = index * SCATTER_STRIDE;
    out[at] = tree.x;
    out[at + 1] = tree.y;
    out[at + 2] = tree.z;
    out[at + 3] = tree.heading;
    out[at + 4] = tree.scale;
    out[at + 5] = 0;
  }
  return out;
}

const sources = new Map<string, { readonly kind: TreeKind; readonly props: Float32Array }>();
let version = 0;

/** Adds the trees of one source and kind; returns their release. Replaces a source of that id. */
export function registerTrees(id: string, kind: TreeKind, props: Float32Array): () => void {
  const entry = { kind, props };
  sources.set(id, entry);
  version += 1;
  return () => {
    if (sources.get(id) !== entry) return;
    sources.delete(id);
    version += 1;
  };
}

/** The registered placements of one kind. */
export function placedTrees(kind: TreeKind): Float32Array[] {
  const found: Float32Array[] = [];
  for (const entry of sources.values()) if (entry.kind === kind) found.push(entry.props);
  return found;
}

/** Changes whenever a source comes or goes. */
export function placedTreesVersion(): number {
  return version;
}
