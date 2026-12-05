import type { ModelSlotId } from '../../../assets/manifest.ts';
import { roadsidePieces } from '../../../systems/placement/roadside-lots.ts';
import { TOWN_BUILDINGS } from '../../town/town-layout.ts';
import type { FarCopy } from './building-far.ts';

/**
 * The building models the world draws far away as impostors (`BuildingImpostors`), and their
 * fixed copies: the lots' buildings and Town's. The lake landmarks' copies are reported by
 * `WorldDressing` once their lake's ground is known (`reportFarCopies`). Pure.
 */

/**
 * The share of each view step (22.5 degrees around, 20 up) at either end where a building's
 * impostor shows its nearest baked view alone. Straight walls and window rows ghost when two
 * views blend, so buildings blend only over the middle 30 % of a step; trees blend all the way.
 */
export const BUILDING_VIEW_EDGE = 0.35;

/** The building models drawn far away as impostors. */
export const BUILDING_IMPOSTOR_MODELS = [
  'house-1',
  'house-2',
  'house-3',
  'house-4',
  'workshop-garage',
  'fuel-station',
  'scrap-shop',
  'museum',
  'lighthouse',
  'quarry-structures',
] as const satisfies readonly ModelSlotId[];

export type BuildingImpostorModel = (typeof BUILDING_IMPOSTOR_MODELS)[number];

/** The fixed copies of each building model: the lots' buildings and Town's. */
export function fixedBuildingCopies(): ReadonlyMap<
  ModelSlotId,
  { readonly lots: readonly FarCopy[]; readonly town: readonly FarCopy[] }
> {
  const models = new Set<string>(BUILDING_IMPOSTOR_MODELS);
  const byModel = new Map<ModelSlotId, { lots: FarCopy[]; town: FarCopy[] }>();
  const entry = (model: ModelSlotId) => {
    let found = byModel.get(model);
    if (found === undefined) {
      found = { lots: [], town: [] };
      byModel.set(model, found);
    }
    return found;
  };
  for (const piece of roadsidePieces()) {
    if (!models.has(piece.model)) continue;
    const { x, y, z, heading, scale } = piece;
    entry(piece.model).lots.push({ x, y, z, heading, scale });
  }
  for (const building of TOWN_BUILDINGS) {
    if (!models.has(building.id)) continue;
    const { x, z, heading } = building.pose;
    entry(building.id).town.push({ x, y: 0, z, heading, scale: 1 });
  }
  return byModel;
}
