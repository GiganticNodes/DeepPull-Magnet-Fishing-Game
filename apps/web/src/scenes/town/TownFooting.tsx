import { Suspense, useLayoutEffect } from 'react';

import { useSlotModel } from '../../assets/loaders.ts';
import { modelGeometry } from '../world/solid-colliders.ts';
import { STAFFED_BUILDINGS, standHeightsOn, useTownFooting } from './town-footing.ts';
import type { TownBuildingId } from './town-layout.ts';

/** Measures where the people of one building stand once its model is in the scene. */
function BuildingFooting({ building }: { readonly building: TownBuildingId }) {
  const model = useSlotModel(building);
  useLayoutEffect(() => {
    if (model === undefined) return undefined;
    const geometry = modelGeometry(model);
    if (geometry === undefined) return undefined;
    const { setBuilding } = useTownFooting.getState();
    setBuilding(building, standHeightsOn(building, geometry));
    return () => {
      setBuilding(building, undefined);
    };
  }, [building, model]);
  return null;
}

/**
 * The footing of the people of Town (`town-footing.ts`): each staffed building's model, once
 * loaded, says how high the surface under its person's feet is. Draws nothing.
 */
export function TownFooting() {
  return (
    <>
      {STAFFED_BUILDINGS.map((building) => (
        <Suspense key={building} fallback={null}>
          <BuildingFooting building={building} />
        </Suspense>
      ))}
    </>
  );
}
