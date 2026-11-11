import type { BufferGeometry } from 'three';

import { TOWN_RADIUS_METERS, headingOf, placeOf } from '../../systems/world-layout.ts';
import {
  TOWN_COLORS,
  benchParts,
  buildingParts,
  fuelPumpParts,
  fuelPumpsInStation,
  lampHeadParts,
  lampPostParts,
} from './buildings.ts';
import { mergeParts, placeParts, solidBoxes, type Part, type SolidBox } from './kit.ts';
import {
  BENCH_POSES,
  LAMP_POSES,
  SQUARE_RADIUS_METERS,
  TOWN_BUILDINGS,
  localToWorld,
  townBuilding,
  type TownBuilding,
  type TownBuildingId,
} from './town-layout.ts';

/**
 * Town assembled from its layout and its placeholder parts: the merged geometries the scene
 * draws and the colliders of everything solid, in world coordinates (the layout already places
 * Town around `placeOf(0)`). Built once when Town mounts; pure and testable without a renderer.
 */

/** The town square's paving and its paths lie just above the ground and under the roads. */
const PAVING_HEIGHT = 0.02;
const PATH_WIDTH = 2.6;

/** The buildings whose fronts get a path from the square. */
const PATHS_TO: readonly TownBuildingId[] = ['scrap-shop', 'workshop-garage', 'museum'];

const TOWN = placeOf(0);

/** A flat strip from the edge of the square to the front of a building. */
function pathTo(building: TownBuilding): Part {
  const front = localToWorld(building.pose, 0, building.depth / 2);
  const dx = front.x - TOWN.x;
  const dz = front.z - TOWN.z;
  const distance = Math.hypot(dx, dz);
  const start = SQUARE_RADIUS_METERS - 1;
  const length = Math.max(0.5, distance - start);
  const middle = start + length / 2;
  return {
    shape: 'box',
    size: [PATH_WIDTH, PAVING_HEIGHT, length],
    at: [TOWN.x + (dx / distance) * middle, 0, TOWN.z + (dz / distance) * middle],
    turn: headingOf(dx, dz),
    color: TOWN_COLORS.path,
  };
}

/** The square, its paths, and its benches, in world coordinates: one static mesh. */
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
    ...BENCH_POSES.flatMap((pose) => placeParts(benchParts(), [pose.x, 0, pose.z], pose.heading)),
  ];
}

export interface TownModels {
  readonly buildings: readonly {
    readonly building: TownBuilding;
    readonly geometry: BufferGeometry;
  }[];
  readonly square: BufferGeometry;
  readonly pump: BufferGeometry;
  readonly lampPost: BufferGeometry;
  readonly lampHead: BufferGeometry;
}

export function buildTownModels(): TownModels {
  return {
    buildings: TOWN_BUILDINGS.map((building) => ({
      building,
      geometry: mergeParts(buildingParts(building)),
    })),
    square: mergeParts(squareParts()),
    pump: mergeParts(fuelPumpParts()),
    lampPost: mergeParts(lampPostParts()),
    lampHead: mergeParts(lampHeadParts()),
  };
}

export function disposeTownModels(models: TownModels): void {
  for (const { geometry } of models.buildings) geometry.dispose();
  models.square.dispose();
  models.pump.dispose();
  models.lampPost.dispose();
  models.lampHead.dispose();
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

/** Every collider of Town: the solid parts of the buildings, the pumps, the benches, the lamps. */
export function townColliders(): TownCollider[] {
  const lamp: SolidBox = { center: [0, 2.2, 0], half: [0.15, 2.2, 0.15], turn: 0 };
  return [
    ...TOWN_BUILDINGS.flatMap((building) =>
      solidBoxes(
        building.kind === 'fuelStation'
          ? [...buildingParts(building), ...fuelPumpsInStation()]
          : buildingParts(building),
      ).map((box) => worldBox(box, building.pose)),
    ),
    ...BENCH_POSES.flatMap((pose) => solidBoxes(benchParts()).map((box) => worldBox(box, pose))),
    ...LAMP_POSES.map((pose) => worldBox(lamp, pose)),
  ];
}

/** True when Town is too far from the camera to be seen: the scene then hides it. */
export function townOutOfSight(cameraDistance: number, loadRadius: number): boolean {
  return cameraDistance > loadRadius + TOWN_RADIUS_METERS;
}
