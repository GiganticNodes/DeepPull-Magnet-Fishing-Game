import type { CharacterId } from '@deeppull/game-data';
import { Quat, type Entity } from 'playcanvas';
import { useEffect, useMemo, useRef } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { useFrame } from '../../engine/host/engine-context.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { Group } from '../../engine/scene/Group.tsx';
import { VERTEX_COLOR_MATERIAL } from '../../scenes/shared/materials.ts';
import { PartsMesh } from '../../scenes/town/PartsMesh.tsx';
import { mergeParts, type MergedParts } from '../../scenes/town/kit.ts';
import { useConversationStore } from '../../systems/interaction/conversation.ts';
import { registerCharacters } from '../../systems/interaction/spots.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { headingOf } from '../../systems/world-layout.ts';
import { wrapAngle } from '../player/on-foot.ts';
import { playerState } from '../player/player-state.ts';
import { JOINTS, standingFigure } from './figure.ts';
import {
  CHARACTER_LOOKS,
  CHARACTER_POSES,
  CHARACTER_SLOTS,
  ROSTER,
  TALK_REACH_METERS,
} from './roster.ts';

/** Characters farther than this from the player rest without moving, in meters. */
const ANIMATE_METERS = 45;
/** Closer than this, a character turns to the player. */
const NOTICE_METERS = 8;
/** How far a character turns from its counter to look at the player, in radians. */
const MAX_TURN = 1.2;
/** How long a character gestures after the player spoke to it, in milliseconds. */
const GESTURE_MS = 2_200;

interface CharacterMeshes {
  readonly id: CharacterId;
  readonly body: MergedParts;
  readonly arm: MergedParts;
}

// Scratch rotation of the frame loop.
const TURN = new Quat();

/** The arm at rest, raised in a wave, or out in a talking gesture, in radians about Z and X. */
function armPose(
  wave: boolean,
  talk: boolean,
  time: number,
  offset: number,
): { readonly z: number; readonly x: number } {
  if (wave) return { z: -2.5 + 0.35 * Math.sin(time * 9 + offset), x: 0 };
  if (talk) return { z: -0.15, x: -0.75 + 0.2 * Math.sin(time * 4 + offset) };
  return {
    z: -0.06 + 0.03 * Math.sin(time * 1.3 + offset),
    x: 0.04 * Math.sin(time * 0.9 + offset),
  };
}

/**
 * The seven characters of PRD 5.4 at their places, as low poly placeholders in the manifest's
 * character slots. Each breathes, turns to the player who comes near, gestures while spoken to,
 * and the angler waves at a player walking up the shore. All of it follows the player's position
 * and the conversation, never game state (CLAUDE.md section 9). Each character registers itself
 * for the interaction prompt.
 */
export function Characters() {
  const reducedMotion = useReducedMotion();
  const meshes = useMemo<CharacterMeshes[]>(
    () =>
      ROSTER.map((id) => {
        const figure = standingFigure(CHARACTER_LOOKS[id]);
        return { id, body: mergeParts(figure.body), arm: mergeParts(figure.arm) };
      }),
    [],
  );
  useEffect(() => registerCharacters(CHARACTER_POSES, TALK_REACH_METERS), []);

  const roots = useRef<(Entity | null)[]>([]);
  const arms = useRef<(Entity | null)[]>([]);
  const yaws = useRef<number[]>(ROSTER.map((id) => CHARACTER_POSES[id].heading));

  useFrame((state, delta) => {
    const time = state.elapsed;
    const { partner } = useConversationStore.getState();
    const now = performance.now();
    for (const [index, id] of ROSTER.entries()) {
      const root = roots.current[index];
      const arm = arms.current[index];
      if (root === null || root === undefined) continue;
      const pose = CHARACTER_POSES[id];
      const dx = playerState.x - pose.x;
      const dz = playerState.z - pose.z;
      const distance = playerState.onFoot ? Math.hypot(dx, dz) : Infinity;
      if (distance > ANIMATE_METERS) continue;

      // Turn to the player within reach of a glance, back to the counter otherwise.
      const toPlayer = wrapAngle(headingOf(dx, dz) - pose.heading);
      const goal =
        pose.heading +
        (distance < NOTICE_METERS ? Math.max(-MAX_TURN, Math.min(MAX_TURN, toPlayer)) : 0);
      const current = yaws.current[index] ?? pose.heading;
      const next = reducedMotion
        ? goal
        : current + wrapAngle(goal - current) * Math.min(1, delta * 4);
      yaws.current[index] = next;
      root.setLocalRotation(quatFromEuler(TURN, 0, next, 0));
      if (!reducedMotion) {
        const at = root.getLocalPosition();
        root.setLocalPosition(at.x, 0.006 * Math.sin(time * 1.8 + index), at.z);
      }

      if (arm === null || arm === undefined) continue;
      const talk = partner?.id === id && now - partner.since < GESTURE_MS;
      // The angler waves a player in from the landing, now and then.
      const wave =
        id === 'angler' &&
        distance > TALK_REACH_METERS * 2 &&
        distance < 30 &&
        Math.sin(time * 0.9) > 0.55;
      const { x, z } = reducedMotion ? { x: 0, z: 0 } : armPose(wave, talk, time, index);
      arm.setLocalRotation(quatFromEuler(TURN, x, 0, z));
    }
  });

  return (
    <>
      {meshes.map((mesh, index) => {
        const pose = CHARACTER_POSES[mesh.id];
        const scale = CHARACTER_LOOKS[mesh.id].scale ?? 1;
        return (
          <Group key={mesh.id} name={mesh.id} position={[pose.x, 0, pose.z]}>
            <Group
              ref={(group) => {
                roots.current[index] = group;
              }}
              rotation={[0, pose.heading, 0]}
              scale={scale}
            >
              <ModelSlot id={CHARACTER_SLOTS[mesh.id]}>
                <PartsMesh parts={mesh.body} material={VERTEX_COLOR_MATERIAL} castShadows />
                <Group
                  ref={(group) => {
                    arms.current[index] = group;
                  }}
                  position={[...JOINTS.shoulderRight]}
                >
                  <PartsMesh parts={mesh.arm} material={VERTEX_COLOR_MATERIAL} castShadows />
                </Group>
              </ModelSlot>
            </Group>
          </Group>
        );
      })}
    </>
  );
}
