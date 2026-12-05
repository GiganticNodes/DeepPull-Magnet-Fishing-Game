import { modelSlotOf, type ModelGroup, type ModelSlotId } from '../../assets/manifest.ts';
import type { QualityPreset } from '../quality.ts';

/**
 * The models that dress the open world beyond what the lots and Town already hold (presentation
 * only, off chain): square furniture, market stalls, planters, yard clutter, picnic spots,
 * campsites, rock outcrops, beached canoes, and the landmarks of the lakes (the Forest Lake
 * waterfall, the City River lighthouse, the quarry's rock crusher and rail siding). Every one is
 * a shipped model slot of a scenery group; `isWorldScenery` keeps everything the player owns or
 * buys, and everything that could come out of a lake, out of the world's props.
 */

/** The scenery models the dressing places. */
export const DRESSING_MODELS = [
  'bench',
  'bush',
  'campfire',
  'camping-tent',
  'canoe',
  'fence',
  'market-stall',
  'mud-patch',
  'rock-small',
  'rock-large',
  'sign-direction',
  'ambient-car-1',
  'ambient-car-2',
  'ambient-car-3',
  'waterfall',
  'lighthouse',
  'quarry-structures',
  'rails',
] as const satisfies readonly ModelSlotId[];

export type DressingModelId = (typeof DRESSING_MODELS)[number];

/**
 * How a dressing model is drawn with distance: small clutter vanishes first, larger props a
 * little later, and the landmarks are seen from across their lake.
 */
export type DressingClass = 'small' | 'medium' | 'landmark';

/**
 * The box of a model on the ground in its own frame (front toward +Z), in meters, as the shipped
 * file measures it (`dressing.test.ts` checks these against the files), and its class.
 */
export interface DressingBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly height: number;
  readonly kind: DressingClass;
}

export const DRESSING_BOXES: Readonly<Record<DressingModelId, DressingBox>> = {
  // A real sized park bench: seat 0.44 m, back 0.87 m (`bench-size.test.ts`).
  bench: { minX: -0.8, maxX: 0.8, minZ: -0.37, maxZ: 0.31, height: 0.87, kind: 'small' },
  bush: { minX: -0.73, maxX: 0.75, minZ: -0.63, maxZ: 0.63, height: 1.2, kind: 'small' },
  campfire: { minX: -0.96, maxX: 0.96, minZ: -0.68, maxZ: 0.51, height: 1.5, kind: 'small' },
  'camping-tent': { minX: -0.96, maxX: 0.96, minZ: -0.99, maxZ: 1, height: 1.34, kind: 'small' },
  canoe: { minX: -0.44, maxX: 0.44, minZ: -2.27, maxZ: 2.27, height: 0.86, kind: 'small' },
  fence: { minX: -1.07, maxX: 1.06, minZ: -0.17, maxZ: 0.2, height: 1.26, kind: 'small' },
  'market-stall': {
    minX: -1.91,
    maxX: 1.91,
    minZ: -1.28,
    maxZ: 1.28,
    height: 3.04,
    kind: 'medium',
  },
  'mud-patch': { minX: -1.48, maxX: 1.51, minZ: -1.07, maxZ: 1.04, height: 0.3, kind: 'small' },
  'rock-small': { minX: -0.96, maxX: 0.92, minZ: -0.84, maxZ: 0.82, height: 1.29, kind: 'small' },
  'rock-large': {
    minX: -1.28,
    maxX: 1.31,
    minZ: -1.09,
    maxZ: 1.16,
    height: 1.47,
    kind: 'medium',
  },
  'sign-direction': {
    minX: -0.91,
    maxX: 0.97,
    minZ: -0.85,
    maxZ: 0.15,
    height: 2.56,
    kind: 'small',
  },
  'ambient-car-1': {
    minX: -1.09,
    maxX: 1.09,
    minZ: -2.27,
    maxZ: 2.27,
    height: 1.78,
    kind: 'medium',
  },
  'ambient-car-2': {
    minX: -1.52,
    maxX: 1.52,
    minZ: -2.58,
    maxZ: 2.56,
    height: 3.84,
    kind: 'medium',
  },
  'ambient-car-3': {
    minX: -1.01,
    maxX: 1.01,
    minZ: -1.79,
    maxZ: 1.79,
    height: 2.11,
    kind: 'medium',
  },
  waterfall: { minX: -2.8, maxX: 2.8, minZ: -2.2, maxZ: 2.76, height: 5.57, kind: 'landmark' },
  lighthouse: { minX: -3.2, maxX: 3.18, minZ: -3.19, maxZ: 5.33, height: 14, kind: 'landmark' },
  'quarry-structures': {
    minX: -6.54,
    maxX: 6.68,
    minZ: -2.38,
    maxZ: 2.3,
    height: 7.46,
    kind: 'landmark',
  },
  rails: { minX: -1.35, maxX: 1.35, minZ: -4.08, maxZ: 4.06, height: 2, kind: 'landmark' },
};

/**
 * How far the outline of a model lies inside its box, along its X and Z: fence panels meet end to
 * end in a run, and the foliage of a bush may touch what stands beside it.
 */
const OUTLINE_INSET: Readonly<Partial<Record<DressingModelId, readonly [number, number]>>> = {
  fence: [0.2, 0],
  bush: [0.35, 0.35],
};

/** A point on the ground. */
interface Spot {
  readonly x: number;
  readonly z: number;
}

/**
 * The outline of a model's box on the ground at a pose (front +Z turned to `heading`, as
 * `localToWorld` of `town-layout.ts` turns it), its corners along the model's X, then its Z.
 */
export function dressingOutline(
  model: DressingModelId,
  pose: { readonly x: number; readonly z: number; readonly heading: number },
  scale = 1,
): Spot[] {
  const box = DRESSING_BOXES[model];
  const [insetX, insetZ] = OUTLINE_INSET[model] ?? [0, 0];
  const minX = (box.minX + insetX) * scale;
  const maxX = (box.maxX - insetX) * scale;
  const minZ = (box.minZ + insetZ) * scale;
  const maxZ = (box.maxZ - insetZ) * scale;
  const cos = Math.cos(pose.heading);
  const sin = Math.sin(pose.heading);
  const at = (x: number, z: number): Spot => ({
    x: pose.x + x * cos + z * sin,
    z: pose.z - x * sin + z * cos,
  });
  return [at(minX, minZ), at(maxX, minZ), at(maxX, maxZ), at(minX, maxZ)];
}

// What never stands in the world as a prop.

/**
 * Model groups that are never world props: what the player owns, buys, or wears (vehicles other
 * than the ambient cars, magnets, cables, detectors and kits, cosmetics, the player), and the
 * catalog of the lakebed (items, containers, hazards, contents). A prop of the catalog would hint
 * at what lies under a lake (CLAUDE.md section 9: nothing in the scenery may depend on or reveal
 * confidential state).
 */
const NEVER_PROP_GROUPS: ReadonlySet<ModelGroup> = new Set<ModelGroup>([
  'magnets',
  'tools',
  'player',
  'cosmetics',
  'items',
  'containers',
  'hazards',
  'contents',
]);

/** The vehicles that are scenery: the ambient cars. The others are the player's upgrades. */
const SCENERY_VEHICLES: ReadonlySet<string> = new Set([
  'ambient-car-1',
  'ambient-car-2',
  'ambient-car-3',
]);

/**
 * True when a model slot may stand in the world as scenery: not an upgrade, a shop good, the
 * player, or anything of the lakebed catalog. Throws for an id that is not in the manifest.
 */
export function isWorldScenery(id: ModelSlotId): boolean {
  const { group } = modelSlotOf(id);
  if (NEVER_PROP_GROUPS.has(group)) return false;
  if (group === 'vehicles') return SCENERY_VEHICLES.has(id);
  return true;
}

// Levels of detail and distance culling.

/**
 * The far end of each level of a class as a share of the preset's distances: clutter shows its
 * finest level only close by and is gone at about 45 m on medium, larger props at about 60 m,
 * and the landmarks reach the edge of the loaded land.
 */
function boundsOf(kind: DressingClass, preset: QualityPreset): readonly number[] {
  const [first] = preset.lodDistances;
  switch (kind) {
    case 'small':
      return [first * 0.15, first * 0.9];
    case 'medium':
      return [first * 0.18, first * 1.2];
    case 'landmark':
      return [first * 0.5, first * 1.6, preset.loadRadius];
  }
}

/**
 * The distance up to which each level of a model is drawn, for a model with `levels` levels: the
 * coarsest level it has reaches as far as the class is drawn at all.
 */
export function dressingLevelBounds(
  kind: DressingClass,
  preset: QualityPreset,
  levels: number,
): number[] {
  const all = boundsOf(kind, preset);
  const count = Math.max(1, Math.min(levels, all.length));
  const bounds = all.slice(0, count);
  bounds[count - 1] = all[all.length - 1] ?? 0;
  return bounds;
}

/** True when the copies of a level cast shadows: every finest level, and a landmark's next. */
export function dressingLevelCasts(kind: DressingClass, level: number): boolean {
  return level === 0 || (level === 1 && kind === 'landmark');
}
