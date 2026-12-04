import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { Group, InstancedMesh } from 'three';
import { Color, MeshStandardMaterial, Object3D } from 'three';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { Characters } from '../../entities/characters/Characters.tsx';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { placeOf } from '../../systems/world-layout.ts';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import { CounterScale } from './CounterScale.tsx';
import { FUEL_PUMP_POSES, LAMP_POSES } from './town-layout.ts';
import {
  buildTownModels,
  disposeTownModels,
  townColliders,
  townOutOfSight,
} from './town-models.ts';

const TOWN = placeOf(0);

/** The glass of the street lamps: lit from within at night, plain glass by day (ADR 0003). */
const LAMP_GLASS = new MeshStandardMaterial({
  color: '#efe8d6',
  emissive: new Color('#ffcf7a'),
  emissiveIntensity: 0,
  flatShading: true,
  roughness: 0.4,
  metalness: 0,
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
 * Town on foot (PRD 5.4 and 13.2): the square, the merchant's shop, the workshop with its
 * garage, the fuel station with its pumps, the museum, the market stall, the notice board, four
 * houses, the street lamps, and the seven characters. Each building is one merged mesh in its
 * manifest slot, the lamps are two instanced meshes, and every solid part is a box collider of
 * one fixed body (ADR 0003). Out of sight, Town is hidden, not unmounted.
 */
export function TownArea({ lampGlow = 0 }: TownAreaProps) {
  const models = useMemo(buildTownModels, []);
  const colliders = useMemo(townColliders, []);
  useEffect(
    () => () => {
      disposeTownModels(models);
    },
    [models],
  );

  useEffect(() => {
    LAMP_GLASS.emissiveIntensity = Math.min(1, Math.max(0, lampGlow)) * LAMP_GLOW_INTENSITY;
  }, [lampGlow]);

  const posts = useRef<InstancedMesh>(null);
  const heads = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const dummy = new Object3D();
    for (const [index, pose] of LAMP_POSES.entries()) {
      dummy.position.set(pose.x, 0, pose.z);
      dummy.rotation.set(0, pose.heading, 0);
      dummy.updateMatrix();
      posts.current?.setMatrixAt(index, dummy.matrix);
      heads.current?.setMatrixAt(index, dummy.matrix);
    }
    for (const mesh of [posts.current, heads.current]) {
      if (mesh === null) continue;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }, [models]);

  // Hidden beyond the load radius of the quality preset, where the fog hides it anyway.
  const town = useRef<Group>(null);
  useFrame(({ camera }) => {
    const group = town.current;
    if (group === null) return;
    const radius = QUALITY_PRESETS[useWorldStore.getState().quality].loadRadius;
    const distance = Math.hypot(camera.position.x - TOWN.x, camera.position.z - TOWN.z);
    group.visible = !townOutOfSight(distance, radius);
  });

  return (
    <>
      <group ref={town}>
        <mesh geometry={models.square} material={VERTEX_COLOR_MATERIAL} receiveShadow />
        {models.buildings.map(({ building, geometry }) => (
          <group
            key={building.id}
            position={[building.pose.x, 0, building.pose.z]}
            rotation-y={building.pose.heading}
          >
            <ModelSlot id={building.id}>
              <mesh geometry={geometry} material={VERTEX_COLOR_MATERIAL} castShadow receiveShadow />
            </ModelSlot>
          </group>
        ))}
        {FUEL_PUMP_POSES.map((pose, index) => (
          <group key={index} position={[pose.x, 0, pose.z]} rotation-y={pose.heading}>
            <ModelSlot id="fuel-pump">
              <mesh geometry={models.pump} material={VERTEX_COLOR_MATERIAL} castShadow />
            </ModelSlot>
          </group>
        ))}
        <instancedMesh
          ref={posts}
          args={[models.lampPost, VERTEX_COLOR_MATERIAL, LAMP_POSES.length]}
          castShadow
        />
        <instancedMesh ref={heads} args={[models.lampHead, LAMP_GLASS, LAMP_POSES.length]} />
      </group>
      <Characters />
      <CounterScale />
      <RigidBody type="fixed" colliders={false}>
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
