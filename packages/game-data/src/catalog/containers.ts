import { LAKE, LAKE_IDS, type LakeId, type PerTier, type ToolClass } from '../types.ts';

/** A chest, safe, or box. It is worth nothing until it is opened (PRD 8.6 and 10.3). */
export interface Container {
  readonly kind: 'container';
  /** Stable on chain code, 49 to 57. */
  readonly code: number;
  readonly name: string;
  readonly toolClass: ToolClass;
  readonly grams: number;
  readonly homeLakes: readonly LakeId[];
  /** Odds of the content tier out of 256, from Junk to Legendary (PRD 11.1). */
  readonly tierWeights: PerTier<number>;
}

const { villagePond: pond, forestLake: forest, cityRiver: river, quarryLake: quarry } = LAKE;
const all = LAKE_IDS;

function container(
  code: number,
  name: string,
  toolClass: ToolClass,
  kilograms: number,
  homeLakes: readonly LakeId[],
  tierWeights: PerTier<number>,
): Container {
  return {
    kind: 'container',
    code,
    name,
    toolClass,
    grams: Math.round(kilograms * 1_000),
    homeLakes,
    tierWeights,
  };
}

/** PRD sections 10.3 and 11.1. */
export const CONTAINERS: readonly Container[] = [
  container(49, 'Tin Coin Box', 1, 1.2, [pond, river], [64, 112, 56, 20, 4, 0]),
  container(50, 'Small Wooden Chest (iron banded)', 1, 4, all, [80, 96, 52, 22, 5, 1]),
  container(51, 'Wooden Chest (iron banded)', 2, 12, [forest, river], [60, 90, 62, 32, 10, 2]),
  container(52, 'Ammo Crate (steel, locked)', 2, 8, [forest], [70, 80, 60, 34, 10, 2]),
  container(53, 'Small Safe', 2, 20, [river], [40, 80, 72, 44, 16, 4]),
  container(54, 'Iron Chest', 3, 45, [quarry, river], [30, 70, 76, 52, 22, 6]),
  container(55, 'Medium Safe', 3, 80, [river], [20, 60, 80, 60, 28, 8]),
  container(56, 'Golden Chest (iron frame, gold trim)', 4, 180, [quarry], [10, 40, 70, 74, 44, 18]),
  container(57, 'Vault Safe', 4, 700, [river], [0, 30, 60, 80, 60, 26]),
];
