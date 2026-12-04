import { useParent } from '@playcanvas/react/hooks';
import { Color, StandardMaterial, type Entity } from 'playcanvas';
import { useLayoutEffect, useMemo, useRef } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { Group, MeshEntity } from '../../engine/scene/Group.tsx';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import { meshFromArrays } from '../../engine/scene/mesh-data.ts';
import {
  SharedMaterial,
  resolveMaterial,
  type MaterialSource,
} from '../../engine/scene/shared-material.ts';
import { Characters } from '../../entities/characters/Characters.tsx';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { placeOf } from '../../systems/world-layout.ts';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import { WET_PAVING_MATERIAL } from '../sky/wet-surfaces.ts';
import { CounterScale } from './CounterScale.tsx';
import type { MergedParts } from './kit.ts';
import { MerchantCounter } from './MerchantCounter.tsx';
import { StationPumps } from './StationPumps.tsx';
import { BENCH_POSES, LAMP_POSES } from './town-layout.ts';
import { buildTownModels, townOutOfSight } from './town-models.ts';
import { TownFooting } from './TownFooting.tsx';
import { TownSolids } from './TownSolids.tsx';

const TOWN = placeOf(0);

/**
 * The glass of the street lamps: lit from within at night, plain glass by day (ADR 0003). three's
 * `roughness: 0.4` is a gloss of 0.6. The sky's night lights (`scenes/sky/NightLights.tsx`) raise
 * its glow from the time of day.
 */
export const TOWN_LAMP_GLASS = new SharedMaterial('lamp-glass', () => {
  const material = new StandardMaterial();
  material.name = 'lamp-glass';
  material.diffuse = new Color().fromString('#efe8d6');
  material.emissive = new Color().fromString('#ffcf7a');
  material.emissiveIntensity = 0;
  material.flatShading = true;
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = 0.6;
  material.update();
  return material;
});

/**
 * Every street lamp's part (its post or its head) as one instanced batch: one draw call for all
 * lamps, culled by the box around all of them (three's `InstancedMesh` with its bounding sphere).
 */
function LampBatch({
  parts,
  material,
  castShadows,
}: {
  readonly parts: MergedParts;
  readonly material: MaterialSource;
  readonly castShadows: boolean;
}) {
  const { app } = useEngine();
  const parent = useParent();
  useLayoutEffect(() => {
    const device = app.graphicsDevice;
    // The instance holds the only reference: disposing the batch destroys the mesh.
    const mesh = meshFromArrays(device, parts);
    const batch = InstanceBatch.of(app, mesh, resolveMaterial(material, device), {
      name: 'lamps',
      cast: castShadows,
      receive: false,
      cull: true,
      capacity: LAMP_POSES.length,
    });
    // The instance matrices are in world space and the entity stays at the origin.
    batch.begin();
    for (const pose of LAMP_POSES) batch.push(pose.x, 0, pose.z, pose.heading, 1, 1, 1);
    batch.end();
    parent.addChild(batch.entity);
    return () => {
      batch.dispose();
    };
  }, [app, parent, parts, material, castShadows]);
  return null;
}

/**
 * Town on foot (PRD 5.4 and 13.2): the square, the merchant's shop, the workshop with its
 * garage, the fuel station with its pumps, the museum, the market stall, the notice board, four
 * houses, the benches, the street lamps, and the seven characters. Each building and bench is
 * the model of its manifest slot, the lamps are two instanced meshes, and everything solid
 * collides as it is drawn
 * (`TownSolids`: the walls of each building's model, the benches, lamps, pumps, and people).
 * Out of sight, Town is hidden, not unmounted.
 */
export function TownArea() {
  const models = useMemo(buildTownModels, []);

  // Hidden beyond the load radius of the quality preset, where the fog hides it anyway.
  const town = useRef<Entity | null>(null);
  useFrame(({ camera }) => {
    const group = town.current;
    if (group === null) return;
    const radius = QUALITY_PRESETS[useWorldStore.getState().quality].loadRadius;
    const at = camera.getPosition();
    const distance = Math.hypot(at.x - TOWN.x, at.z - TOWN.z);
    group.enabled = !townOutOfSight(distance, radius);
  });

  return (
    <>
      <Group ref={town} name="town">
        <MeshEntity
          name="town-square"
          mesh={models.square}
          material={WET_PAVING_MATERIAL}
          receiveShadows
        />
        {models.buildings.map(({ building, geometry }) => (
          <Group
            key={building.id}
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
        <LampBatch parts={models.lampPost} material={VERTEX_COLOR_MATERIAL} castShadows />
        <LampBatch parts={models.lampHead} material={TOWN_LAMP_GLASS} castShadows={false} />
      </Group>
      <Characters />
      <TownFooting />
      <CounterScale />
      <TownSolids />
    </>
  );
}
