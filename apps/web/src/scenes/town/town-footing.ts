import type { CharacterId } from '@deeppull/game-data';
import { create } from 'zustand';

import type { SolidGeometry } from '../../systems/collision/solid-shapes.ts';
import { placedTriangles, standHeight } from '../../systems/placement/footing.ts';
import { COUNTER_SPOTS, type CounterSpot, type TownBuildingId } from './town-layout.ts';

/**
 * The height each person of Town stands at: on the surface of its building's model under its
 * feet (the fuel station's slab is 0.28 m up), or on the ground while the building shows its
 * placeholder. Measured from the loaded model (`TownFooting`), so a person never sinks into a
 * slab or floats over the ground whichever model stands there. Presentation only.
 */

/** The footprint of a person's soles, as the placement checks measure it. */
export const FOOT_RADIUS_METERS = 0.3;
/** The highest step a surface under the feet may be: a slab or a step, never a canopy. */
export const STEP_REACH_METERS = 0.6;

const IN_PLACE = { x: 0, y: 0, z: 0, yaw: 0, scale: 1 } as const;

/** The height a person of a counter stands at on its building's model. */
export function counterStandHeight(spot: CounterSpot, building: SolidGeometry): number {
  return standHeight(
    placedTriangles(building, IN_PLACE),
    { x: spot.x, z: spot.z, radius: FOOT_RADIUS_METERS },
    0,
    STEP_REACH_METERS,
  );
}

/** The heights of the people of one building, on its model. */
export function standHeightsOn(
  building: TownBuildingId,
  geometry: SolidGeometry,
): Partial<Record<CharacterId, number>> {
  const heights: Partial<Record<CharacterId, number>> = {};
  for (const spot of COUNTER_SPOTS) {
    if (spot.building === building) heights[spot.character] = counterStandHeight(spot, geometry);
  }
  return heights;
}

/** The buildings that have a person at their counter. */
export const STAFFED_BUILDINGS: readonly TownBuildingId[] = [
  ...new Set(COUNTER_SPOTS.map((spot) => spot.building)),
];

interface TownFootingState {
  /** Heights of the people whose building's model is in the scene; the others stand at 0. */
  readonly heights: Partial<Record<CharacterId, number>>;
  /** Sets the heights of a building's people, or puts them back on the ground. */
  readonly setBuilding: (
    building: TownBuildingId,
    heights: Partial<Record<CharacterId, number>> | undefined,
  ) => void;
}

export const useTownFooting = create<TownFootingState>()((set) => ({
  heights: {},
  setBuilding: (building, heights) => {
    set((state) => {
      const others = new Set<string>(
        COUNTER_SPOTS.filter((spot) => spot.building === building).map((spot) => spot.character),
      );
      const next = Object.fromEntries(
        Object.entries(state.heights).filter(([id]) => !others.has(id)),
      ) as Partial<Record<CharacterId, number>>;
      return { heights: { ...next, ...heights } };
    });
  },
}));
