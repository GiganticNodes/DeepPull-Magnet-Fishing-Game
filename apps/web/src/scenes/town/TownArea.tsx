import type { Entity } from 'playcanvas';
import { useLayoutEffect, useMemo, useRef } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { Group, MeshEntity } from '../../engine/scene/Group.tsx';
import { Characters } from '../../entities/characters/Characters.tsx';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { placeOf } from '../../systems/world-layout.ts';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import { placedModelHidden } from '../world/impostor/building-far.ts';
import { openGround } from '../world/paving-exposure.ts';
import {
  attachPavingTextures,
  exposePavingDebug,
  PAVING_MATERIALS,
  setPavingStains,
} from '../world/paving-material.ts';
import { buildPavingMeshes } from '../world/paving-mesh.ts';
import { CounterScale } from './CounterScale.tsx';
import { MerchantCounter } from './MerchantCounter.tsx';
import { stationOilStains, stationSlabDrawn, stationSlabPiece } from './station-slab.ts';
import { StationPumps } from './StationPumps.tsx';
import { BENCH_POSES } from './town-layout.ts';
import { buildTownModels, squarePaving, townOutOfSight } from './town-models.ts';
import { TownFooting } from './TownFooting.tsx';
import { TownSolids } from './TownSolids.tsx';

const TOWN = placeOf(0);

/**
 * Town on foot (PRD 5.4 and 13.2): the square, the merchant's shop, the workshop with its
 * garage, the fuel station with its pumps, the museum, the market stall, the notice board, four
 * houses, the benches, and the seven characters. Each building and bench is the model of its
 * manifest slot, and everything solid collides as it is drawn (`TownSolids`: the walls of each
 * building's model, the benches, lamps, pumps, and people). The street lamps are the lots'
 * ornate lamp, drawn with the lots' lamps (`townLampPieces`, `RoadsideLots`).
 * Out of sight, Town is hidden, not unmounted.
 */
export function TownArea() {
  const models = useMemo(buildTownModels, []);
  // The square of granite setts and its gravel paths, one draw each (`paving-mesh.ts`).
  // The fuel station's forecourt over its model's slab, every edge fraying into the model's rim.
  const paving = useMemo(
    () => [
      ...buildPavingMeshes(squarePaving(), openGround),
      ...(stationSlabDrawn() ? buildPavingMeshes([stationSlabPiece()], () => true) : []),
    ],
    [],
  );
  const { app } = useEngine();
  useLayoutEffect(() => {
    setPavingStains('station', stationOilStains());
    attachPavingTextures(app);
    exposePavingDebug(app);
  }, [app]);

  // Hidden beyond the load radius of the quality preset, where the fog hides it anyway.
  const town = useRef<Entity | null>(null);
  const placed = useRef(new Map<string, Entity>());
  useFrame(({ camera }) => {
    const group = town.current;
    if (group === null) return;
    const radius = QUALITY_PRESETS[useWorldStore.getState().quality].loadRadius;
    const at = camera.getPosition();
    const distance = Math.hypot(at.x - TOWN.x, at.z - TOWN.z);
    group.enabled = !townOutOfSight(distance, radius);
    // Far away a building's model hands over to its impostor (`BuildingImpostors`).
    const preset = QUALITY_PRESETS[useWorldStore.getState().quality];
    for (const { building } of models.buildings) {
      const entity = placed.current.get(building.id);
      if (entity === undefined) continue;
      entity.enabled = !placedModelHidden(building.id, building.pose.x, building.pose.z, preset);
    }
  });

  return (
    <>
      <Group ref={town} name="town">
        {paving.map(([kind, mesh]) => (
          <MeshEntity
            key={kind}
            name={`town-square-${kind}`}
            mesh={mesh}
            material={PAVING_MATERIALS[kind]}
            receiveShadows
          />
        ))}
        {models.buildings.map(({ building, geometry }) => (
          <Group
            key={building.id}
            ref={(entity: Entity | null) => {
              if (entity === null) placed.current.delete(building.id);
              else placed.current.set(building.id, entity);
            }}
            name={building.id}
            position={[building.pose.x, 0, building.pose.z]}
            rotation={[0, building.pose.heading, 0]}
          >
            <ModelSlot id={building.id}>
              <MeshEntity
                mesh={geometry}
                material={VERTEX_COLOR_MATERIAL}
                castShadows
                receiveShadows
              />
            </ModelSlot>
          </Group>
        ))}
        <StationPumps pump={models.pump} />
        <MerchantCounter fallback={models.counter} />
        {BENCH_POSES.map((pose, index) => (
          <Group
            key={`bench-${index}`}
            name="bench"
            position={[pose.x, 0, pose.z]}
            rotation={[0, pose.heading, 0]}
          >
            <ModelSlot id="bench" castShadows receiveShadows>
              <MeshEntity
                mesh={models.bench}
                material={VERTEX_COLOR_MATERIAL}
                castShadows
                receiveShadows
              />
            </ModelSlot>
          </Group>
        ))}
      </Group>
      <Characters />
      <TownFooting />
      <CounterScale />
      <TownSolids />
    </>
  );
}
