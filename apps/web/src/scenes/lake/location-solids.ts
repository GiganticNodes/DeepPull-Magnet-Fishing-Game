import { useMemo } from 'react';

import type { LoadedModel } from '../../assets/loaders.ts';
import { solidGroups } from '../../systems/collision/collision-groups.ts';
import { placeSolid } from '../../systems/collision/solid-placement.ts';
import { LOCATION_ASSET_SOLIDS } from '../../systems/collision/solid-rules.ts';
import {
  frameToWorld,
  placementWorldYaw,
  type LocationData,
  type LocationFrame,
} from '../../systems/locations/location-data.ts';
import { measuredShape, modelGeometry } from '../world/solid-colliders.ts';
import { useFixedSolids, type PlacedSolid } from '../world/static-solids.ts';

/**
 * The solid placements of a location (its trees, boulders, rock clusters, and sign:
 * `LOCATION_ASSET_SOLIDS`), each measured from its model and placed as the layout places it.
 * Its structures collide as triangle meshes already (`buildLocation`); reeds, lily pads, tufts,
 * bushes, and pebbles stay passable.
 */
export function locationSolids(
  data: LocationData,
  frame: LocationFrame,
  models: ReadonlyMap<string, LoadedModel | undefined>,
): PlacedSolid[] {
  const placed: PlacedSolid[] = [];
  for (const [index, placement] of data.placements.entries()) {
    const rule = LOCATION_ASSET_SOLIDS.get(placement.asset);
    const model = models.get(placement.model);
    if (rule === undefined || model === undefined) continue;
    const shape = measuredShape(model, rule, () => modelGeometry(model));
    if (shape === undefined) continue;
    const at = frameToWorld(frame, placement.across, placement.toward);
    const solid = placeSolid(shape, {
      x: at.x,
      y: placement.up,
      z: at.z,
      yaw: placementWorldYaw(frame, placement.rotationY),
      scale: placement.scale,
    });
    if (solid === undefined) continue;
    placed.push({
      key: `${data.location}:${index}`,
      solid,
      groups: solidGroups(rule.size),
    });
  }
  return placed;
}

/** The colliders of a location's solid placements while it is built. */
export function useLocationSolids(
  built: { readonly data: LocationData; readonly frame: LocationFrame } | undefined,
  models: ReadonlyMap<string, LoadedModel | undefined>,
): void {
  const items = useMemo(
    () => (built === undefined ? [] : locationSolids(built.data, built.frame, models)),
    [built, models],
  );
  useFixedSolids(items);
}
