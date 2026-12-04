import { useParent } from '@playcanvas/react/hooks';
import { Color, StandardMaterial, type Entity } from 'playcanvas';
import { useLayoutEffect, useMemo, useRef } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { CuboidCollider } from '../../engine/physics/colliders.tsx';
import { RigidBody } from '../../engine/physics/RigidBody.tsx';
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
import { CounterScale } from './CounterScale.tsx';
import type { MergedParts } from './kit.ts';
import { FUEL_PUMP_POSES, LAMP_POSES } from './town-layout.ts';
import { buildTownModels, townColliders, townOutOfSight } from './town-models.ts';

const TOWN = placeOf(0);

/**
 * The glass of the street lamps: lit from within at night, plain glass by day (ADR 0003). three's
 * `roughness: 0.4` is a gloss of 0.6.
 */
const LAMP_GLASS = new SharedMaterial('lamp-glass', () => {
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

/** How bright a lamp glows at full night. */
const LAMP_GLOW_INTENSITY = 2.4;

export interface TownAreaProps {
  /**
   * How much the street lamps glow, from 0 by day to 1 at night. The living world (Task 5)
   * drives it from the time of day; the lamps are emissive glass, not lights.
   */
  readonly lampGlow?: number;
}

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
 * houses, the street lamps, and the seven characters. Each building is one merged mesh in its
 * manifest slot, the lamps are two instanced meshes, and every solid part is a box collider of
 * one fixed body (ADR 0003). Out of sight, Town is hidden, not unmounted.
 */
export function TownArea({ lampGlow = 0 }: TownAreaProps) {
  const { app } = useEngine();
  const models = useMemo(buildTownModels, []);
  const colliders = useMemo(townColliders, []);

  useLayoutEffect(() => {
    const glass = LAMP_GLASS.get(app.graphicsDevice);
    glass.emissiveIntensity = Math.min(1, Math.max(0, lampGlow)) * LAMP_GLOW_INTENSITY;
    glass.update();
  }, [app, lampGlow]);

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
          material={VERTEX_COLOR_MATERIAL}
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
        {FUEL_PUMP_POSES.map((pose, index) => (
          <Group
            key={index}
            name="fuel-pump"
            position={[pose.x, 0, pose.z]}
            rotation={[0, pose.heading, 0]}
          >
            <ModelSlot id="fuel-pump">
              <MeshEntity mesh={models.pump} material={VERTEX_COLOR_MATERIAL} castShadows />
            </ModelSlot>
          </Group>
        ))}
        <LampBatch parts={models.lampPost} material={VERTEX_COLOR_MATERIAL} castShadows />
        <LampBatch parts={models.lampHead} material={LAMP_GLASS} castShadows={false} />
      </Group>
      <Characters />
      <CounterScale />
      <RigidBody type="fixed">
        {colliders.map((box, index) => (
          <CuboidCollider
            key={index}
            args={[box.half[0], box.half[1], box.half[2]]}
            position={[box.center[0], box.center[1], box.center[2]]}
            rotation={[0, box.turn, 0]}
          />
        ))}
      </RigidBody>
    </>
  );
}
