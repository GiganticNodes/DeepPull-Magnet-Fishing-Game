import { Suspense, useMemo } from 'react';

import { useSlotModel, type LoadedModel } from '../../assets/loaders.ts';
import type { ModelSlotId } from '../../assets/manifest.ts';
import { CHARACTER_LOOKS, CHARACTER_POSES, ROSTER } from '../../entities/characters/roster.ts';
import {
  CHARACTER_GROUPS,
  RAMP_GROUPS,
  STAIR_GROUPS,
  solidGroups,
} from '../../systems/collision/collision-groups.ts';
import {
  characterSolid,
  placeSolid,
  placeTerraces,
  type PlacedTerrace,
  type WorldSolid,
} from '../../systems/collision/solid-placement.ts';
import {
  SLOT_SOLIDS,
  TERRACED_SLOTS,
  type SolidSize,
} from '../../systems/collision/solid-rules.ts';
import type { Pose } from '../../systems/world-layout.ts';
import { measuredShape, measuredTerraces, modelGeometry } from '../world/solid-colliders.ts';
import { useFixedSolids, type PlacedSolid } from '../world/static-solids.ts';
import { useTownFooting } from './town-footing.ts';
import { BENCH_POSES, FUEL_PUMP_POSES, TOWN_BUILDINGS, type TownBuilding } from './town-layout.ts';
import {
  benchPlaceholderColliders,
  townBuildingColliders,
  townFurnitureColliders,
  type TownCollider,
} from './town-models.ts';

/** A placeholder box of Town as a world solid. */
function boxSolid(box: TownCollider): WorldSolid {
  return {
    kind: 'cuboid',
    x: box.center[0],
    y: box.center[1],
    z: box.center[2],
    halfX: box.half[0],
    halfY: box.half[1],
    halfZ: box.half[2],
    yaw: box.turn,
  };
}

function placedBoxes(prefix: string, boxes: readonly TownCollider[], size: SolidSize) {
  return boxes.map((box, index): PlacedSolid => ({
    key: `${prefix}:${index}`,
    solid: boxSolid(box),
    groups: solidGroups(size),
  }));
}

/** The collider a model slot's rule measures from its model, placed at a pose of Town. */
function modelSolid(id: ModelSlotId, model: LoadedModel, pose: Pose): PlacedSolid | undefined {
  const rule = SLOT_SOLIDS[id];
  if (rule === undefined) return undefined;
  const shape = measuredShape(model, rule, () => modelGeometry(model));
  if (shape === undefined) return undefined;
  const solid = placeSolid(shape, { x: pose.x, y: 0, z: pose.z, yaw: pose.heading, scale: 1 });
  return solid === undefined ? undefined : { key: id, solid, groups: solidGroups(rule.size) };
}

/**
 * The colliders of a terraced building's model at a pose of Town (`TERRACED_SLOTS`): its steps
 * and slabs, its walls, and the vehicle's ramps. Undefined for a building measured as one
 * outline.
 */
/** The collision groups of a part of a building's terraces. */
function groupsOf(part: PlacedTerrace['part']): number {
  if (part === 'ramp') return RAMP_GROUPS;
  if (part === 'stair') return STAIR_GROUPS;
  return solidGroups('bulk');
}

function terraceSolids(id: ModelSlotId, model: LoadedModel, pose: Pose): PlacedSolid[] | undefined {
  const rule = TERRACED_SLOTS[id];
  if (rule === undefined) return undefined;
  const terraces = measuredTerraces(model, rule, () => modelGeometry(model));
  if (terraces.boxes.length === 0) return undefined;
  return placeTerraces(terraces, { x: pose.x, y: 0, z: pose.z, yaw: pose.heading, scale: 1 }).map(
    (placed, index) => ({
      key: `${id}:${placed.part}:${index}`,
      solid: placed.solid,
      groups: groupsOf(placed.part),
    }),
  );
}

/** A building's placeholder colliders, while its model loads or when it has none. */
function PlaceholderSolids({ building }: { readonly building: TownBuilding }) {
  useFixedSolids(
    useMemo(() => placedBoxes(building.id, townBuildingColliders(building), 'bulk'), [building]),
  );
  return null;
}

/**
 * A building of Town collides with what is drawn: the terraces of its model (`TERRACED_SLOTS`)
 * or its walls (`SLOT_SOLIDS`), or its placeholder's solid parts while there is no model.
 */
function BuildingSolids({ building }: { readonly building: TownBuilding }) {
  const model = useSlotModel(building.id);
  const items = useMemo(() => {
    if (model === undefined)
      return placedBoxes(building.id, townBuildingColliders(building), 'bulk');
    const terraces = terraceSolids(building.id, model, building.pose);
    if (terraces !== undefined) return terraces;
    const measured = modelSolid(building.id, model, building.pose);
    return measured === undefined
      ? placedBoxes(building.id, townBuildingColliders(building), 'bulk')
      : [measured];
  }, [model, building]);
  useFixedSolids(items);
  return null;
}

/** The fuel pumps, by the box of their model; the placeholder station brings its own. */
function PumpSolids() {
  const model = useSlotModel('fuel-pump');
  // The station's model brings its own pumps, which its walls cover (`StationPumps`).
  const station = useSlotModel('fuel-station');
  const items = useMemo(
    () =>
      model === undefined || station !== undefined
        ? []
        : FUEL_PUMP_POSES.flatMap((pose, index) => {
            const placed = modelSolid('fuel-pump', model, pose);
            return placed === undefined ? [] : [{ ...placed, key: `fuel-pump:${index}` }];
          }),
    [model, station],
  );
  useFixedSolids(items);
  return null;
}

/** The benches of the square, by their model as drawn; their placeholder parts without it. */
function BenchSolids() {
  const model = useSlotModel('bench');
  const items = useMemo(() => {
    const measured =
      model === undefined
        ? []
        : BENCH_POSES.flatMap((pose, index) => {
            const placed = modelSolid('bench', model, pose);
            return placed === undefined ? [] : [{ ...placed, key: `bench:${index}` }];
          });
    return measured.length === BENCH_POSES.length
      ? measured
      : placedBoxes('bench', benchPlaceholderColliders(), 'thin');
  }, [model]);
  useFixedSolids(items);
  return null;
}

/**
 * The colliders of Town (PRD 5.4): the buildings and the pumps as their models stand, the
 * benches and the street lamps, and a capsule for each character of the roster (the angler at
 * Village Pond included), so the player walks around people and the vehicle stops at them. The
 * characters only turn in place, so their capsules are fixed, standing where the people stand:
 * on the surface under their feet (`town-footing.ts`, the attendant on the station's slab).
 */
export function TownSolids() {
  const furniture = useMemo(() => placedBoxes('town', townFurnitureColliders(), 'thin'), []);
  const footing = useTownFooting((state) => state.heights);
  const characters = useMemo(
    () =>
      ROSTER.map((id): PlacedSolid => ({
        key: `character:${id}`,
        solid: characterSolid(
          CHARACTER_POSES[id].x,
          footing[id] ?? 0,
          CHARACTER_POSES[id].z,
          CHARACTER_LOOKS[id].scale ?? 1,
        ),
        groups: CHARACTER_GROUPS,
      })),
    [footing],
  );
  useFixedSolids(furniture);
  useFixedSolids(characters);
  return (
    <>
      {TOWN_BUILDINGS.map((building) => (
        <Suspense key={building.id} fallback={<PlaceholderSolids building={building} />}>
          <BuildingSolids building={building} />
        </Suspense>
      ))}
      <Suspense fallback={null}>
        <PumpSolids />
      </Suspense>
      <Suspense fallback={null}>
        <BenchSolids />
      </Suspense>
    </>
  );
}
