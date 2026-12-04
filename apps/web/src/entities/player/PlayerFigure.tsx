import type { Entity } from 'playcanvas';
import { useMemo, useRef } from 'react';

import { useFrame } from '../../engine/host/engine-context.ts';
import { RAD_TO_DEG, damp } from '../../engine/math/scalar.ts';
import { Group } from '../../engine/scene/Group.tsx';
import { VERTEX_COLOR_MATERIAL } from '../../scenes/shared/materials.ts';
import { mergeParts } from '../../scenes/town/kit.ts';
import { PartsMesh } from '../../scenes/town/PartsMesh.tsx';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { JOINTS, figureParts } from '../characters/figure.ts';
import { PLAYER_LOOK } from '../characters/roster.ts';
import { WALK_SPEED } from './on-foot.ts';
import { playerState } from './player-state.ts';

/** How far the legs swing at full walking speed, in radians. */
const STRIDE = 0.65;
/** Steps per meter walked, in radians of the stride cycle. */
const CADENCE = 2.9;

/** Turns a limb about its joint's X axis (three's `rotation.x`; one angle needs no Euler order). */
function swingLimb(limb: Entity | null, radians: number): void {
  limb?.setLocalEulerAngles(radians * RAD_TO_DEG, 0, 0);
}

/**
 * The player's own figure on foot (PRD 15.3 group 8) as a low poly placeholder, shown until the
 * player model of the manifest's `player` slot is loaded (`PlayerModel`): it breathes while
 * standing and swings its legs and arms while walking, at the pace the on foot rig reports.
 * Five meshes: the body and the four limbs on their joints.
 */
export function PlayerFigure() {
  const reducedMotion = useReducedMotion();
  // CPU geometry only: each `PartsMesh` builds its mesh on the device and frees it again.
  const parts = useMemo(() => {
    const figure = figureParts(PLAYER_LOOK);
    return {
      body: mergeParts(figure.body),
      legLeft: mergeParts(figure.legLeft),
      legRight: mergeParts(figure.legRight),
      armLeft: mergeParts(figure.armLeft),
      armRight: mergeParts(figure.armRight),
    };
  }, []);

  const root = useRef<Entity>(null);
  const legLeft = useRef<Entity>(null);
  const legRight = useRef<Entity>(null);
  const armLeft = useRef<Entity>(null);
  const armRight = useRef<Entity>(null);
  const phase = useRef(0);
  const swing = useRef(0);

  useFrame((state, delta) => {
    const speed = playerState.speed;
    const pace = Math.min(1, speed / WALK_SPEED);
    phase.current += delta * speed * CADENCE;
    const target = reducedMotion ? 0 : pace;
    swing.current = damp(swing.current, target, 10, delta);
    const angle = Math.sin(phase.current) * STRIDE * swing.current;
    swingLimb(legLeft.current, angle);
    swingLimb(legRight.current, -angle);
    swingLimb(armLeft.current, -angle * 0.8);
    swingLimb(armRight.current, angle * 0.8);
    if (root.current !== null && !reducedMotion) {
      const breath = 0.006 * Math.sin(state.elapsed * 1.8);
      root.current.setLocalPosition(
        0,
        swing.current > 0.05 ? Math.abs(Math.sin(phase.current)) * 0.035 * swing.current : breath,
        0,
      );
    }
  });

  const material = VERTEX_COLOR_MATERIAL;
  return (
    <Group ref={root} name="player-figure">
      <PartsMesh parts={parts.body} material={material} castShadows />
      <Group ref={legLeft} position={[...JOINTS.hipLeft]}>
        <PartsMesh parts={parts.legLeft} material={material} castShadows />
      </Group>
      <Group ref={legRight} position={[...JOINTS.hipRight]}>
        <PartsMesh parts={parts.legRight} material={material} castShadows />
      </Group>
      <Group ref={armLeft} position={[...JOINTS.shoulderLeft]}>
        <PartsMesh parts={parts.armLeft} material={material} castShadows />
      </Group>
      <Group ref={armRight} position={[...JOINTS.shoulderRight]}>
        <PartsMesh parts={parts.armRight} material={material} castShadows />
      </Group>
    </Group>
  );
}
