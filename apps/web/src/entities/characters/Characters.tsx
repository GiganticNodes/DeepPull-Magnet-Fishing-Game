import type { CharacterId } from '@deeppull/game-data';
import { Quat, type Entity } from 'playcanvas';
import { useEffect, useMemo, useRef } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import type { SlotClips } from '../../assets/slot-clips.ts';
import { useFrame } from '../../engine/host/engine-context.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { Group, MeshEntity } from '../../engine/scene/Group.tsx';
import { VERTEX_COLOR_MATERIAL } from '../../scenes/shared/materials.ts';
import { mergeParts, type MergedParts } from '../../scenes/town/kit.ts';
import { useTownFooting } from '../../scenes/town/town-footing.ts';
import { merchantClock, useMerchantStore } from '../../state/merchant-store.ts';
import { useConversationStore } from '../../systems/interaction/conversation.ts';
import { registerCharacters } from '../../systems/interaction/spots.ts';
import { scaleClipAt, type ScaleClip } from '../../systems/town/counter-scale.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { headingOf } from '../../systems/world-layout.ts';
import { wrapAngle } from '../player/on-foot.ts';
import { playerState } from '../player/player-state.ts';
import { NO_GREETING, characterClip, nextGreeting, type Greeting } from './character-clips.ts';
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

/** The weigh of everyone but the merchant. */
const NO_WEIGH: ScaleClip = { clip: 'idle' };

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
 * The seven characters of PRD 5.4 at their places: their models from the manifest's character
 * slots, or low poly placeholders until those load. Each turns to the player who comes near. A
 * model idles (each from its own point of the loop), greets a player who walks up and talks
 * when spoken to with its `talk` clip, and the merchant weighs at his counter in step with the
 * counter scale (`useMerchantStore`). A placeholder breathes, gestures while spoken to, and the
 * angler's waves at a player walking up the shore. All of it follows the player's position and
 * the conversation, never game state (CLAUDE.md section 9). Each character registers itself for
 * the interaction prompt.
 */
export function Characters() {
  const reducedMotion = useReducedMotion();
  // Each person stands on the surface under its feet: a building's slab, or the ground.
  const footing = useTownFooting((state) => state.heights);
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
  /** The clips of each loaded character model (`ModelSlot` advances them). */
  const clips = useRef<(SlotClips | undefined)[]>([]);
  const greetings = useRef<Greeting[]>(ROSTER.map(() => NO_GREETING));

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

      // The model's clip: the idle, a talk when spoken to or greeting, the merchant's weigh.
      const model = clips.current[index];
      if (model !== undefined) {
        const greeting = nextGreeting(
          greetings.current[index] ?? NO_GREETING,
          distance,
          time,
          NOTICE_METERS,
        );
        greetings.current[index] = greeting;
        const weigh =
          id === 'merchant'
            ? scaleClipAt(useMerchantStore.getState().weighStartedAt, merchantClock())
            : NO_WEIGH;
        const choice = characterClip({
          talkingFor: partner?.id === id ? (now - partner.since) / 1_000 : undefined,
          greeting: time < greeting.until,
          weigh,
        });
        const shown =
          choice.clip === 'weigh' ? model.playAt('weigh', choice.time) : model.play(choice.clip);
        if (!shown) model.play('idle');
      }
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
      // The placeholder breathes by bobbing; a model breathes in its idle, feet on the ground.
      if (!reducedMotion && model === undefined) {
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
        // The placeholder is one adult figure, scaled down for the kid; the models come at
        // their real size (the kid's is 1.42 m, `KID_HEIGHT_METERS`).
        const scale = CHARACTER_LOOKS[mesh.id].scale ?? 1;
        return (
          <Group key={mesh.id} name={mesh.id} position={[pose.x, footing[mesh.id] ?? 0, pose.z]}>
            <Group
              ref={(group) => {
                roots.current[index] = group;
              }}
              rotation={[0, pose.heading, 0]}
            >
              <ModelSlot
                id={CHARACTER_SLOTS[mesh.id]}
                castShadows
                onClips={(placed) => {
                  clips.current[index] = placed;
                }}
              >
                <Group scale={scale}>
                  <MeshEntity mesh={mesh.body} material={VERTEX_COLOR_MATERIAL} castShadows />
                  <Group
                    ref={(group) => {
                      arms.current[index] = group;
                    }}
                    position={[...JOINTS.shoulderRight]}
                  >
                    <MeshEntity mesh={mesh.arm} material={VERTEX_COLOR_MATERIAL} castShadows />
                  </Group>
                </Group>
              </ModelSlot>
            </Group>
          </Group>
        );
      })}
    </>
  );
}
