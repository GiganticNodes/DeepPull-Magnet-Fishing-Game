import { entranceOf } from '../../systems/placement/entrances.ts';
import { PAVING_TOP, WAY_TOP } from '../../systems/terrain/ground-layers.ts';
import { TOWN_RADIUS_METERS, headingOf, placeOf } from '../../systems/world-layout.ts';
import { pavingPieceOfPart, type PavingPiece } from '../world/paving-mesh.ts';
import {
  TOWN_COLORS,
  benchParts,
  buildingParts,
  fuelPumpParts,
  fuelPumpsInStation,
  merchantCounterParts,
} from './buildings.ts';
import {
  mergeParts,
  placeParts,
  solidBoxes,
  type MergedParts,
  type Part,
  type SolidBox,
} from './kit.ts';
import {
  BENCH_POSES,
  LAMP_POSES,
  MERCHANT_COUNTER,
  SQUARE_RADIUS_METERS,
  TOWN_BUILDINGS,
  TOWN_CHARACTER_POSES,
  localToWorld,
  townBuilding,
  type TownBuilding,
  type TownBuildingId,
} from './town-layout.ts';

/**
 * Town assembled from its layout and its placeholder parts: the merged triangles the scene
 * draws and the colliders of everything solid, in world coordinates (the layout already places
 * Town around `placeOf(0)`). Built once when Town mounts; pure and testable without a graphics
 * device (the scene turns the parts into meshes, `MeshEntity`).
 */

/**
 * The town square's paving lies just above the ground and under the roads that cross it; its
 * paths start under its edge, so the two never share a surface (`ground-layers.ts`).
 */
const PAVING_HEIGHT = PAVING_TOP;
const PATH_HEIGHT = WAY_TOP;
const PATH_WIDTH = 2.6;

/** The buildings whose fronts get a path from the square. */
const PATHS_TO: readonly TownBuildingId[] = ['scrap-shop', 'workshop-garage', 'museum'];

const TOWN = placeOf(0);
/** The merchant at his counter, which stands in his frame. */
const MERCHANT = TOWN_CHARACTER_POSES.merchant;

/**
 * Where the merchant's counter stands in the world: the centre of its base, turned as the
 * merchant is. The counter's model (`merchant-counter`, C-207) has its origin there, its front
 * toward the customer (+Z of the merchant's frame).
 */
export function merchantCounterPose(): { x: number; z: number; heading: number } {
  const { x, back, front } = MERCHANT_COUNTER;
  return { ...localToWorld(MERCHANT, x, (back + front) / 2), heading: MERCHANT.heading };
}

/** The counter's placeholder parts in the counter's own frame, its base centre at the origin. */
export function merchantCounterFallback(): Part[] {
  const { x, back, front } = MERCHANT_COUNTER;
  return placeParts(merchantCounterParts(), [-x, 0, -(back + front) / 2]);
}

/**
 * A flat strip from under the edge of the square to the entrance of a building: the foot of its
 * steps, the edge of its apron, or its wall (`BUILDING_ENTRANCES`), never under them. It starts
 * a meter inside the square's outline (its sides are well inside the inscribed circle there),
 * one layer lower, so the square's edge draws the joint and no grass shows between them.
 */
function pathTo(building: TownBuilding): Part {
  const entrance = entranceOf(building.id) ?? { x: 0, z: building.depth / 2 };
  const front = localToWorld(building.pose, entrance.x, entrance.z);
  const dx = front.x - TOWN.x;
  const dz = front.z - TOWN.z;
  const distance = Math.hypot(dx, dz);
  const start = SQUARE_RADIUS_METERS - 1;
  const length = Math.max(0.5, distance - start);
  const middle = start + length / 2;
  return {
    shape: 'box',
    size: [PATH_WIDTH, PATH_HEIGHT, length],
    at: [TOWN.x + (dx / distance) * middle, 0, TOWN.z + (dz / distance) * middle],
    turn: headingOf(dx, dz),
    color: TOWN_COLORS.path,
  };
}

/**
 * The square and its paths, in world coordinates: one static mesh. The benches (`bench`) and
 * the merchant's counter are drawn on their own, by their models (`TownArea`, `MerchantCounter`).
 */
export function squareParts(): Part[] {
  return [
    {
      shape: 'cylinder',
      size: [SQUARE_RADIUS_METERS * 2, PAVING_HEIGHT, SQUARE_RADIUS_METERS * 2],
      at: [TOWN.x, 0, TOWN.z],
      sides: 24,
      color: TOWN_COLORS.paving,
    },
    ...PATHS_TO.map((id) => pathTo(townBuilding(id))),
  ];
}

/**
 * The square and its paths as the paving the scene draws (`paving-mesh.ts`): the square of old
 * granite setts, the paths of gravel, each with the outline and height of its part above.
 */
export function squarePaving(): PavingPiece[] {
  return squareParts().map((part) =>
    pavingPieceOfPart(part, part.shape === 'cylinder' ? 'stone' : 'gravel'),
  );
}

export interface TownModels {
  readonly buildings: readonly {
    readonly building: TownBuilding;
    readonly geometry: MergedParts;
  }[];
  /** The merchant's counter in its own frame, drawn until its model is shipped. */
  readonly counter: MergedParts;
  /** A bench in its own frame, drawn only while the `bench` model is not shipped. */
  readonly bench: MergedParts;
  readonly pump: MergedParts;
}

export function buildTownModels(): TownModels {
  return {
    buildings: TOWN_BUILDINGS.map((building) => ({
      building,
      geometry: mergeParts(buildingParts(building)),
    })),
    counter: mergeParts(merchantCounterFallback()),
    bench: mergeParts(benchParts()),
    pump: mergeParts(fuelPumpParts()),
  };
}

/** A collider of Town in world coordinates. Town lies at the origin of the region. */
export type TownCollider = SolidBox;

function worldBox(box: SolidBox, pose: { x: number; z: number; heading: number }): TownCollider {
  const center = localToWorld(pose, box.center[0], box.center[2]);
  return {
    center: [center.x, box.center[1], center.z],
    half: box.half,
    turn: pose.heading + box.turn,
  };
}

/**
 * The colliders of one building's placeholder: its solid parts, and the pumps of the fuel
 * station. A building whose model is in the scene collides with its model's walls instead
 * (`TownSolids`).
 */
export function townBuildingColliders(building: TownBuilding): TownCollider[] {
  return solidBoxes(
    building.kind === 'fuelStation'
      ? [...buildingParts(building), ...fuelPumpsInStation()]
      : buildingParts(building),
  ).map((box) => worldBox(box, building.pose));
}

/**
 * The merchant's counter as one solid block, in his frame: its whole footprint from the ground to
 * its top, as the model (C-207) and its placeholder stand. The model is a closed counter on the
 * customer side and an open set of shelves on his side, which nobody walks into.
 */
export function merchantCounterCollider(): SolidBox {
  const { x, back, front, width, top } = MERCHANT_COUNTER;
  return {
    center: [x, top / 2, (back + front) / 2],
    half: [width / 2, top / 2, (front - back) / 2],
    turn: 0,
  };
}

/**
 * The colliders of the street lamps and the merchant's counter of Town. The benches collide by
 * their model (`TownSolids`), or by `benchPlaceholderColliders` while it is not shipped.
 */
export function townFurnitureColliders(): TownCollider[] {
  const lamp: SolidBox = { center: [0, 2.2, 0], half: [0.15, 2.2, 0.15], turn: 0 };
  return [
    ...LAMP_POSES.map((pose) => worldBox(lamp, pose)),
    worldBox(merchantCounterCollider(), MERCHANT),
  ];
}

/** The colliders of the benches' placeholder parts, for a world without the `bench` model. */
export function benchPlaceholderColliders(): TownCollider[] {
  return BENCH_POSES.flatMap((pose) => solidBoxes(benchParts()).map((box) => worldBox(box, pose)));
}

/** Every collider of Town: the solid parts of the buildings, the pumps, the benches, the lamps. */
export function townColliders(): TownCollider[] {
  return [
    ...TOWN_BUILDINGS.flatMap(townBuildingColliders),
    ...townFurnitureColliders(),
    ...benchPlaceholderColliders(),
  ];
}

/** True when Town is too far from the camera to be seen: the scene then hides it. */
export function townOutOfSight(cameraDistance: number, loadRadius: number): boolean {
  return cameraDistance > loadRadius + TOWN_RADIUS_METERS;
}
