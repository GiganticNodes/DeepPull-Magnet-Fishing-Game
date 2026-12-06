import { modelSlotOf } from '../../assets/manifest.ts';
import { GROUND_LAYER_GAP } from '../../systems/terrain/ground-layers.ts';
import type { PavingPiece } from '../world/paving-mesh.ts';
import { localToWorld, townBuilding } from './town-layout.ts';

/**
 * The fuel station's forecourt slab (bug 117): the model (`fuel-station.glb`, B-081) bakes its
 * concrete slab into the building's one hero material, so the slab is drawn again on top as a
 * piece of paved ground of its own kind (`'station'` in `paving-look.ts`): worn concrete in
 * world space with bay joints, oil stains where cars stand at the pumps, and an edge that frays
 * into the model's own mossy rim. Pure.
 *
 * Measured from the shipped model in its own frame (+z toward the road): the slab's top lies at
 * 0.283 m (0.273 m on the third level), spanning x 5.69 m and z 4.23 m either side of the origin
 * with corners chamfered 0.42 m (the third level spans x 5.29 m only, so the piece stops there),
 * the two pump islands stand at x -3.69 to -0.70 and 1.10 to 3.90, z 1.19 to 3.67, and the pumps
 * at x -1.82 and 2.16, z 2.96.
 */

/** Height of the model's slab top in its frame, meters. */
export const STATION_SLAB_TOP = 0.283;
/** Half the drawn piece across and along the model's frame, and its chamfer, meters. */
export const STATION_SLAB_HALF_X = 5.25;
export const STATION_SLAB_HALF_Z = 4.2;
export const STATION_SLAB_CHAMFER = 0.42;

/** The outline of the drawn slab in the model's frame, counter-clockwise in (x, z). */
export function stationSlabOutline(): readonly (readonly [number, number])[] {
  const x = STATION_SLAB_HALF_X;
  const z = STATION_SLAB_HALF_Z;
  const c = STATION_SLAB_CHAMFER;
  return [
    [-x + c, -z],
    [x - c, -z],
    [x, -z + c],
    [x, z - c],
    [x - c, z],
    [-x + c, z],
    [-x, z - c],
    [-x, -z + c],
  ];
}

/** True when the station's model is shipped: the piece lies on its slab, never on a placeholder. */
export function stationSlabDrawn(): boolean {
  return modelSlotOf('fuel-station').available;
}

/** The slab as a paved piece in the world, a layer gap over the model's slab top. */
export function stationSlabPiece(): PavingPiece {
  const { pose } = townBuilding('fuel-station');
  return {
    kind: 'station',
    outline: stationSlabOutline().map(([x, z]) => {
      const point = localToWorld(pose, x, z);
      return [point.x, point.z] as const;
    }),
    top: STATION_SLAB_TOP + GROUND_LAYER_GAP,
    x: pose.x,
    z: pose.z,
    heading: pose.heading,
  };
}

/** An oil stain on the slab: its middle in the world, radius in meters, and strength 0 to 1. */
export interface OilStain {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly strength: number;
}

/**
 * The oil and fuel stains, in the model's frame: spills under the nozzles where a car stands in
 * each of the three lanes along the islands (outside each island and between them), the drips
 * of its engine further in, and two small ones in front of the islands.
 */
export const STATION_STAINS_LOCAL: readonly OilStain[] = [
  { x: -4.35, z: 3.0, radius: 0.7, strength: 0.9 },
  { x: -4.5, z: 1.0, radius: 0.55, strength: 0.7 },
  { x: 0.2, z: 2.9, radius: 0.65, strength: 0.9 },
  { x: 0.15, z: 1.0, radius: 0.5, strength: 0.6 },
  { x: 4.5, z: 3.0, radius: 0.75, strength: 0.9 },
  { x: 4.55, z: 1.1, radius: 0.5, strength: 0.65 },
  { x: -2.3, z: 3.9, radius: 0.35, strength: 0.6 },
  { x: 2.5, z: 3.9, radius: 0.3, strength: 0.5 },
];

/** The stains in the world. */
export function stationOilStains(): readonly OilStain[] {
  const { pose } = townBuilding('fuel-station');
  return STATION_STAINS_LOCAL.map((stain) => {
    const point = localToWorld(pose, stain.x, stain.z);
    return { ...stain, x: point.x, z: point.z };
  });
}
