import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { MathUtils, type Group } from 'three';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { VERTEX_COLOR_MATERIAL } from '../../scenes/shared/materials.ts';
import { mergeParts } from '../../scenes/town/kit.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { JOINTS, figureParts } from '../characters/figure.ts';
import { PLAYER_LOOK } from '../characters/roster.ts';
import { WALK_SPEED } from './on-foot.ts';
import { playerState } from './player-state.ts';

/** How far the legs swing at full walking speed, in radians. */
const STRIDE = 0.65;
/** Steps per meter walked, in radians of the stride cycle. */
const CADENCE = 2.9;

/**
 * The player's own figure on foot (PRD 15.3 group 8), a low poly placeholder in the manifest's
 * `player` slot: it breathes while standing and swings its legs and arms while walking, at the
 * pace the on foot rig reports. Five meshes: the body and the four limbs on their joints.
 */
export function PlayerFigure() {
  const reducedMotion = useReducedMotion();
  const geometries = useMemo(() => {
    const parts = figureParts(PLAYER_LOOK);
    return {
      body: mergeParts(parts.body),
      legLeft: mergeParts(parts.legLeft),
      legRight: mergeParts(parts.legRight),
      armLeft: mergeParts(parts.armLeft),
      armRight: mergeParts(parts.armRight),
    };
  }, []);
  useEffect(
    () => () => {
      for (const geometry of Object.values(geometries)) geometry.dispose();
    },
    [geometries],
  );

  const root = useRef<Group>(null);
  const legLeft = useRef<Group>(null);
  const legRight = useRef<Group>(null);
  const armLeft = useRef<Group>(null);
  const armRight = useRef<Group>(null);
  const phase = useRef(0);
  const swing = useRef(0);

  useFrame((state, delta) => {
    const speed = playerState.speed;
    const pace = Math.min(1, speed / WALK_SPEED);
    phase.current += delta * speed * CADENCE;
    const target = reducedMotion ? 0 : pace;
    swing.current = MathUtils.damp(swing.current, target, 10, delta);
    const angle = Math.sin(phase.current) * STRIDE * swing.current;
    if (legLeft.current !== null) legLeft.current.rotation.x = angle;
    if (legRight.current !== null) legRight.current.rotation.x = -angle;
    if (armLeft.current !== null) armLeft.current.rotation.x = -angle * 0.8;
    if (armRight.current !== null) armRight.current.rotation.x = angle * 0.8;
    if (root.current !== null && !reducedMotion) {
      const breath = 0.006 * Math.sin(state.clock.elapsedTime * 1.8);
      root.current.position.y =
        swing.current > 0.05 ? Math.abs(Math.sin(phase.current)) * 0.035 * swing.current : breath;
    }
  });

  const material = VERTEX_COLOR_MATERIAL;
  return (
    <ModelSlot id="player">
      <group ref={root}>
        <mesh geometry={geometries.body} material={material} castShadow />
        <group ref={legLeft} position={[...JOINTS.hipLeft]}>
          <mesh geometry={geometries.legLeft} material={material} castShadow />
        </group>
        <group ref={legRight} position={[...JOINTS.hipRight]}>
          <mesh geometry={geometries.legRight} material={material} castShadow />
        </group>
        <group ref={armLeft} position={[...JOINTS.shoulderLeft]}>
          <mesh geometry={geometries.armLeft} material={material} castShadow />
        </group>
        <group ref={armRight} position={[...JOINTS.shoulderRight]}>
          <mesh geometry={geometries.armRight} material={material} castShadow />
        </group>
      </group>
    </ModelSlot>
  );
}
