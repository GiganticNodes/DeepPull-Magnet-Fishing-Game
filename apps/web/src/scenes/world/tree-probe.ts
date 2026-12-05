import type { ImpostorData } from '../../assets/impostor-data.ts';
import { drawnGroundHeight } from '../../systems/terrain/drawn-ground.ts';
import {
  cameraInModel,
  towardCamera,
  viewSamples,
  type Vec3,
  type ViewSample,
} from './impostor/impostor-views.ts';
import type { ForcedTreeTier } from './tree-layer.ts';

/**
 * A development probe of the region's trees for before and after checks
 * (`window.deepPullTrees`): the trees nearest a point with what draws each one now (its tier and
 * dissolve) and the impostor views its picture blends, the copies of each tree batch, and a
 * switch that holds every near tree at one tier to compare the model and its picture side by
 * side. Production builds install nothing.
 */

/** One tree as the scatter field holds it (`ScatterField.treesNear`). */
export interface ProbedTree {
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly scale: number;
  /** Meters on the ground from the camera. */
  readonly distance: number;
  /** The bands whose batches hold it now and how much of it each draws (0 to 1). */
  readonly drawn: readonly { readonly model: string; readonly share: number }[];
}

export interface TreeProbeSource {
  readonly treesNear: (x: number, z: number, count: number) => readonly ProbedTree[];
  readonly impostorOf: (kind: string) => ImpostorData | undefined;
  readonly camera: () => Vec3;
  /** Holds every managed tree at one tier for side by side checks, or lets them choose. */
  readonly force: (tier: ForcedTreeTier | undefined) => void;
  /** The copies each tree batch draws now. */
  readonly batches: () => unknown;
}

/** The views a tree's picture blends for a camera, rounded for a log line. */
export function probeViews(
  data: ImpostorData,
  tree: ProbedTree,
  camera: Vec3,
): readonly ViewSample[] {
  const local = cameraInModel(camera, tree.x, tree.y, tree.z, tree.heading, tree.scale);
  const rowStep =
    data.elevations.length > 1
      ? (((data.elevations[1] ?? 0) - (data.elevations[0] ?? 0)) * Math.PI) / 180
      : 0;
  return viewSamples(
    { azimuths: data.azimuths, rows: data.elevations.length, rowStep },
    towardCamera(local, data.center),
  )
    .filter((sample) => sample.weight > 1e-3)
    .map((sample) => ({ ...sample, weight: Math.round(sample.weight * 1000) / 1000 }));
}

export function installTreeProbe(source: TreeProbeSource): () => void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return () => undefined;
  const holder = window as unknown as Record<string, unknown>;
  const probe = {
    /** The `count` trees nearest `(x, z)` (default: the camera), with bands and views. */
    near: (x?: number, z?: number, count = 5) => {
      const camera = source.camera();
      return source.treesNear(x ?? camera[0], z ?? camera[2], count).map((tree) => {
        const data = source.impostorOf(tree.kind);
        return {
          ...tree,
          views: data === undefined ? [] : probeViews(data, tree, camera),
        };
      });
    },
    camera: () => source.camera(),
    force: (tier?: ForcedTreeTier) => {
      source.force(tier);
      return tier ?? 'free';
    },
    batches: () => source.batches(),
    /** The height of the drawn region ground at `(x, z)`. */
    ground: (x: number, z: number) => drawnGroundHeight(x, z),
  };
  holder.deepPullTrees = probe;
  return () => {
    if (holder.deepPullTrees === probe) delete holder.deepPullTrees;
  };
}
