import { useParent } from '@playcanvas/react/hooks';
import {
  BUFFER_STATIC,
  BoundingBox,
  Color,
  Entity,
  Mat4,
  MeshInstance,
  Quat,
  StandardMaterial,
  Vec3,
  VertexBuffer,
  VertexFormat,
  type Material,
} from 'playcanvas';
import { useLayoutEffect, useMemo, useRef } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { CuboidCollider } from '../../engine/physics/colliders.tsx';
import { RigidBody } from '../../engine/physics/RigidBody.tsx';
import { Group } from '../../engine/scene/Group.tsx';
import { Characters } from '../../entities/characters/Characters.tsx';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { placeOf } from '../../systems/world-layout.ts';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import { CounterScale } from './CounterScale.tsx';
import { PartsMesh } from './PartsMesh.tsx';
import { meshOfParts, type MergedParts } from './kit.ts';
import { FUEL_PUMP_POSES, LAMP_POSES } from './town-layout.ts';
import { buildTownModels, townColliders, townOutOfSight } from './town-models.ts';

const TOWN = placeOf(0);

/**
 * The glass of the street lamps: lit from within at night, plain glass by day (ADR 0003). three's
 * `roughness: 0.4` is a gloss of 0.6.
 */
const LAMP_GLASS = (() => {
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
})();

/** How bright a lamp glows at full night. */
const LAMP_GLOW_INTENSITY = 2.4;

export interface TownAreaProps {
  /**
   * How much the street lamps glow, from 0 by day to 1 at night. The living world (Task 5)
   * drives it from the time of day; the lamps are emissive glass, not lights.
   */
  readonly lampGlow?: number;
}

// Scratch values of the lamp matrices.
const LAMP_TURN = new Quat();
const LAMP_AT = new Vec3();
const ONE = new Vec3(1, 1, 1);
const LAMP_MATRIX = new Mat4();
const LAMP_BOX = new BoundingBox();

/**
 * Every street lamp's part (its post or its head) as one instanced mesh: one draw call for all
 * lamps, culled by the box around all of them (three's `InstancedMesh` with its bounding sphere).
 */
function LampBatch({
  parts,
  material,
  castShadows,
}: {
  readonly parts: MergedParts;
  readonly material: Material;
  readonly castShadows: boolean;
}) {
  const { app } = useEngine();
  const parent = useParent();
  useLayoutEffect(() => {
    const device = app.graphicsDevice;
    const mesh = meshOfParts(device, parts);
    const matrices = new Float32Array(LAMP_POSES.length * 16);
    const bounds = new BoundingBox();
    for (const [index, pose] of LAMP_POSES.entries()) {
      LAMP_AT.set(pose.x, 0, pose.z);
      LAMP_MATRIX.setTRS(LAMP_AT, quatFromEuler(LAMP_TURN, 0, pose.heading, 0), ONE);
      matrices.set(LAMP_MATRIX.data, index * 16);
      LAMP_BOX.setFromTransformedAabb(mesh.aabb, LAMP_MATRIX);
      if (index === 0) bounds.copy(LAMP_BOX);
      else bounds.add(LAMP_BOX);
    }
    const buffer = new VertexBuffer(
      device,
      VertexFormat.getDefaultInstancingFormat(device),
      LAMP_POSES.length,
      { usage: BUFFER_STATIC, data: matrices },
    );
    const instance = new MeshInstance(mesh, material);
    instance.setInstancing(buffer, true);
    instance.instancingCount = LAMP_POSES.length;
    const entity = new Entity('lamps', app);
    entity.addComponent('render', {
      meshInstances: [instance],
      castShadows,
      receiveShadows: false,
    });
    // The instance matrices are in world space and the entity stays at the origin, so the box
    // around the lamps is the one to cull with.
    if (entity.render !== undefined) entity.render.customAabb = bounds;
    parent.addChild(entity);
    return () => {
      entity.destroy();
      buffer.destroy();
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
  const models = useMemo(buildTownModels, []);
  const colliders = useMemo(townColliders, []);

  useLayoutEffect(() => {
    LAMP_GLASS.emissiveIntensity = Math.min(1, Math.max(0, lampGlow)) * LAMP_GLOW_INTENSITY;
    LAMP_GLASS.update();
  }, [lampGlow]);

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
        <PartsMesh
          name="town-square"
          parts={models.square}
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
              <PartsMesh
                parts={geometry}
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
              <PartsMesh parts={models.pump} material={VERTEX_COLOR_MATERIAL} castShadows />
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
