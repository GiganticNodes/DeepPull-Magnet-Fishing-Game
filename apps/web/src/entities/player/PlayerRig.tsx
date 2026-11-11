import { PerspectiveCamera } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import {
  CapsuleCollider,
  RigidBody,
  useBeforePhysicsStep,
  useRapier,
  type RapierCollider,
  type RapierRigidBody,
} from '@react-three/rapier';
import { useEffect, useMemo, useRef } from 'react';
import { MathUtils, Quaternion, Vector3, type PerspectiveCamera as Camera } from 'three';

import type { LocationId } from '@deeppull/game-data';

import { useWorldStore } from '../../state/world-store.ts';
import { readMove, type MoveAxes } from '../../systems/input/input.ts';
import { LEAVE_TALK_METERS, useConversationStore } from '../../systems/interaction/conversation.ts';
import {
  pickInteractable,
  registeredInteractables,
  useInteractionStore,
} from '../../systems/interaction/registry.ts';
import { registerFishingSpots } from '../../systems/interaction/spots.ts';
import { canWalkUp } from '../../systems/interaction/use-interaction.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { forwardOf, headingOf, terrainHeight } from '../../systems/world-layout.ts';
import {
  CAPSULE_CENTER,
  CAPSULE_HALF_HEIGHT,
  CAPSULE_RADIUS,
  GRAVITY,
  TURN_SPEED,
  confine,
  rightOf,
  spawnPose,
  turnToward,
  walkVelocity,
  wrapAngle,
} from './on-foot.ts';
import { PlayerFigure } from './PlayerFigure.tsx';
import { playerState, takeSpawnRequest } from './player-state.ts';

/** The third person camera: meters behind the player, its pitch, and its height of aim. */
const CAMERA_DISTANCE = 5.2;
const CAMERA_PITCH = 0.34;
const CAMERA_PITCH_RANGE = [0.08, 0.95] as const;
const AIM_HEIGHT = 1.45;
/** Over the shoulder at a counter: closer, beside the player, aimed past the character. */
const COUNTER_DISTANCE = 3.4;
const COUNTER_SIDE = 1.1;
/** How fast the camera follows; higher is snappier. */
const CAMERA_DAMPING = 6;
/** How fast the camera swings behind a player walking forward, in radians per second. */
const FOLLOW_RATE = 1.6;
/** After a drag, the camera leaves the view alone this long, in milliseconds. */
const DRAG_HOLD_MS = 2_500;
/** Radians per pixel of a drag on the world. */
const DRAG_YAW = 0.006;
const DRAG_PITCH = 0.004;
/** The camera keeps this far in front of whatever the ray from the player hits. */
const CAMERA_CLEARANCE = 0.3;
/** Falls never get faster than this, in meters per second. */
const TERMINAL_SPEED = 30;

const STILL: MoveAxes = { x: 0, y: 0 };

// Scratch values of the frame loop and the physics step: one player exists, so one set of each.
const DESIRED = { x: 0, y: 0, z: 0 };
const NEXT = { x: 0, y: 0, z: 0 };
const TURN = new Quaternion();
const UP = new Vector3(0, 1, 0);
const FEET = new Vector3();
const AIM = new Vector3();
const GOAL = new Vector3();
const LOOK = new Vector3();

/** What the rig remembers between steps and frames, on a ref: never React state. */
interface Motion {
  heading: number;
  yaw: number;
  pitch: number;
  fallSpeed: number;
  draggedAt: number;
  cameraPlaced: boolean;
  /** True until the player is placed at the spawn of the area it just stood up in. */
  spawnPending: boolean;
}

/**
 * Puts the player on its feet at the spot the driving system asked for, or at the area's spawn.
 */
function standUp(rigid: RapierRigidBody, area: LocationId, state: Motion): void {
  const pose = takeSpawnRequest() ?? spawnPose(area);
  const feet = { x: pose.x, y: terrainHeight(pose.x, pose.z), z: pose.z };
  rigid.setEnabled(true);
  rigid.setTranslation(feet, true);
  rigid.setNextKinematicTranslation(feet);
  TURN.setFromAxisAngle(UP, pose.heading);
  rigid.setRotation(TURN, true);
  state.heading = pose.heading;
  state.yaw = pose.heading;
  state.fallSpeed = 0;
  state.cameraPlaced = false;
  state.spawnPending = false;
}

/**
 * The player on foot (open world plan ruling 4), in Town and at every lake: a capsule moved by
 * Rapier's kinematic character controller with the movement axes of the input core, the
 * placeholder figure, and a third person camera that owns the view while the player walks. It
 * picks what the player faces for the interaction prompt, and over a counter the camera looks
 * past the player's shoulder at the character. Dragging on the world turns the view.
 */
export function PlayerRig() {
  const mode = useWorldStore((state) => state.mode);
  const area = useWorldStore((state) => state.area);
  const focus = useWorldStore((state) => state.focus);
  const onFoot = mode === 'onFoot' && area !== 'road';
  const ownsCamera = onFoot && focus !== 'fishing';

  const { world, rapier } = useRapier();
  const gl = useThree((state) => state.gl);
  const reducedMotion = useReducedMotion();
  const body = useRef<RapierRigidBody>(null);
  const collider = useRef<RapierCollider>(null);
  const camera = useRef<Camera>(null);
  const motion = useRef<Motion>({
    heading: 0,
    yaw: 0,
    pitch: CAMERA_PITCH,
    fallSpeed: 0,
    draggedAt: -Infinity,
    cameraPlaced: false,
    spawnPending: true,
  });
  const ray = useMemo(() => new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }), [rapier]);

  // Created and removed in one effect: a memoized controller would outlive the cleanup that
  // frees it when an effect runs twice (React strict mode, a remount), and the next frame
  // would call into freed memory.
  const controller = useRef<ReturnType<typeof world.createCharacterController> | undefined>(
    undefined,
  );
  useEffect(() => {
    const created = world.createCharacterController(0.02);
    created.enableAutostep(0.35, 0.2, false);
    created.enableSnapToGround(0.4);
    created.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    created.setSlideEnabled(true);
    controller.current = created;
    return () => {
      controller.current = undefined;
      world.removeCharacterController(created);
    };
  }, [world]);

  useEffect(() => registerFishingSpots(), []);

  // While the player drives, the walking body leaves the physics world, so the vehicle and the
  // camera rays never meet an invisible capsule.
  useEffect(() => {
    body.current?.setEnabled(onFoot);
  }, [onFoot]);

  // Standing up in an area, or leaving the ground to the vehicle. The body may not exist yet on
  // the first render, so the frame loop places the player once it does.
  useEffect(() => {
    playerState.onFoot = onFoot;
    useConversationStore.getState().endTalk();
    motion.current.spawnPending = onFoot;
    if (!onFoot) {
      useInteractionStore.getState().setFocused(undefined);
      playerState.speed = 0;
      body.current?.setEnabled(false);
    }
  }, [onFoot, area]);

  // Dragging on the world turns the view around the player.
  useEffect(() => {
    if (!ownsCamera) return;
    const canvas = gl.domElement;
    let last: { x: number; y: number; id: number } | undefined;
    const down = (event: PointerEvent): void => {
      if (event.button !== 0) return;
      last = { x: event.clientX, y: event.clientY, id: event.pointerId };
      canvas.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent): void => {
      if (last?.id !== event.pointerId) return;
      const state = motion.current;
      state.yaw = wrapAngle(state.yaw - (event.clientX - last.x) * DRAG_YAW);
      state.pitch = MathUtils.clamp(
        state.pitch + (event.clientY - last.y) * DRAG_PITCH,
        CAMERA_PITCH_RANGE[0],
        CAMERA_PITCH_RANGE[1],
      );
      state.draggedAt = performance.now();
      last = { x: event.clientX, y: event.clientY, id: event.pointerId };
    };
    const up = (event: PointerEvent): void => {
      if (last?.id !== event.pointerId) return;
      last = undefined;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    return () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
    };
  }, [gl, ownsCamera]);

  // Walking, at the fixed rate of the physics world.
  useBeforePhysicsStep((physics) => {
    const rigid = body.current;
    const capsule = collider.current;
    const kcc = controller.current;
    const { mode: nowMode, area: nowArea } = useWorldStore.getState();
    if (rigid === null || capsule === null || kcc === undefined) return;
    if (nowMode !== 'onFoot' || nowArea === 'road') return;
    const dt = physics.timestep;
    const state = motion.current;
    if (state.spawnPending) {
      standUp(rigid, nowArea, state);
      return;
    }
    const velocity = walkVelocity(canWalkUp() ? readMove() : STILL, state.yaw);

    state.fallSpeed = Math.min(state.fallSpeed + GRAVITY * dt, TERMINAL_SPEED);
    DESIRED.x = velocity.x * dt;
    DESIRED.y = -state.fallSpeed * dt;
    DESIRED.z = velocity.z * dt;
    kcc.computeColliderMovement(capsule, DESIRED);
    const moved = kcc.computedMovement();
    if (kcc.computedGrounded()) state.fallSpeed = 0;

    const from = rigid.translation();
    const confined = confine(nowArea, { x: from.x + moved.x, z: from.z + moved.z });
    const floor = terrainHeight(confined.x, confined.z);
    NEXT.x = confined.x;
    NEXT.z = confined.z;
    NEXT.y = Math.max(from.y + moved.y, floor);
    if (NEXT.y === floor) state.fallSpeed = 0;
    rigid.setNextKinematicTranslation(NEXT);

    // Face the way of walking; standing at a character, face the character.
    const speed = Math.hypot(NEXT.x - from.x, NEXT.z - from.z) / dt;
    const { partner } = useConversationStore.getState();
    if (Math.hypot(velocity.x, velocity.z) > 0.1) {
      state.heading = turnToward(state.heading, headingOf(velocity.x, velocity.z), TURN_SPEED * dt);
    } else if (partner !== undefined) {
      const toward = headingOf(partner.position.x - NEXT.x, partner.position.z - NEXT.z);
      state.heading = turnToward(state.heading, toward, TURN_SPEED * dt);
    }
    TURN.setFromAxisAngle(UP, state.heading);
    rigid.setNextKinematicRotation(TURN);
    playerState.speed = speed;
  });

  useFrame((_, delta) => {
    const rigid = body.current;
    if (rigid === null || !playerState.onFoot) return;
    const state = motion.current;
    const { area: nowArea } = useWorldStore.getState();
    // Placed here too, so a paused physics world still shows the player where it stands up.
    if (state.spawnPending && nowArea !== 'road') standUp(rigid, nowArea, state);
    const feet = rigid.translation();
    FEET.set(feet.x, feet.y, feet.z);
    playerState.x = feet.x;
    playerState.y = feet.y;
    playerState.z = feet.z;
    playerState.heading = state.heading;

    // What the player faces now, for the prompt; and leaving a character ends the talk.
    const interaction = useInteractionStore.getState();
    interaction.setFocused(
      canWalkUp() ? pickInteractable(registeredInteractables(), playerState) : undefined,
    );
    const conversation = useConversationStore.getState();
    const partner = conversation.partner;
    if (
      partner !== undefined &&
      Math.hypot(partner.position.x - feet.x, partner.position.z - feet.z) > LEAVE_TALK_METERS
    ) {
      conversation.endTalk();
    }

    const view = camera.current;
    if (view === null) return;
    const { focus: nowFocus } = useWorldStore.getState();
    const counter = nowFocus === 'counter' && partner !== undefined;
    AIM.set(feet.x, feet.y + AIM_HEIGHT, feet.z);
    let distance = CAMERA_DISTANCE;
    let side = 0;
    if (counter) {
      // Over the shoulder, looking past the player at the character.
      const toward = headingOf(partner.position.x - feet.x, partner.position.z - feet.z);
      state.yaw = wrapAngle(state.yaw + wrapAngle(toward - state.yaw) * Math.min(1, delta * 3));
      distance = COUNTER_DISTANCE;
      side = COUNTER_SIDE;
      AIM.x = (feet.x + partner.position.x) / 2;
      AIM.z = (feet.z + partner.position.z) / 2;
    } else if (performance.now() - state.draggedAt > DRAG_HOLD_MS && playerState.speed > 0.5) {
      // Swing behind a player who walks, unless the player walks toward the camera.
      const gap = wrapAngle(state.heading - state.yaw);
      if (Math.abs(gap) < Math.PI * 0.6) {
        state.yaw = wrapAngle(state.yaw + MathUtils.clamp(gap, -1, 1) * FOLLOW_RATE * delta);
      }
    }
    const forward = forwardOf(state.yaw);
    const right = rightOf(state.yaw);
    const back = Math.cos(state.pitch) * distance;
    GOAL.set(
      AIM.x - forward.x * back + right.x * side,
      AIM.y + Math.sin(state.pitch) * distance,
      AIM.z - forward.z * back + right.z * side,
    );

    // Keep the camera on the near side of walls between it and the player.
    LOOK.copy(GOAL).sub(AIM);
    const reach = LOOK.length();
    if (reach > 1e-3) {
      LOOK.divideScalar(reach);
      ray.origin.x = AIM.x;
      ray.origin.y = AIM.y;
      ray.origin.z = AIM.z;
      ray.dir.x = LOOK.x;
      ray.dir.y = LOOK.y;
      ray.dir.z = LOOK.z;
      const hit = world.castRay(ray, reach, true, undefined, undefined, undefined, rigid);
      if (hit !== null) {
        GOAL.copy(AIM).addScaledVector(LOOK, Math.max(0.5, hit.timeOfImpact - CAMERA_CLEARANCE));
      }
    }
    GOAL.y = Math.max(GOAL.y, terrainHeight(GOAL.x, GOAL.z) + 0.4);

    if (reducedMotion || !state.cameraPlaced) {
      view.position.copy(GOAL);
      state.cameraPlaced = true;
    } else {
      view.position.x = MathUtils.damp(view.position.x, GOAL.x, CAMERA_DAMPING, delta);
      view.position.y = MathUtils.damp(view.position.y, GOAL.y, CAMERA_DAMPING, delta);
      view.position.z = MathUtils.damp(view.position.z, GOAL.z, CAMERA_DAMPING, delta);
    }
    view.lookAt(AIM);
  });

  return (
    <>
      <RigidBody ref={body} type="kinematicPosition" colliders={false}>
        <CapsuleCollider
          ref={collider}
          args={[CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS]}
          position={[0, CAPSULE_CENTER, 0]}
        />
        <group visible={onFoot}>
          <PlayerFigure />
        </group>
      </RigidBody>
      {ownsCamera ? (
        <PerspectiveCamera ref={camera} makeDefault fov={55} near={0.2} far={1_200} />
      ) : null}
    </>
  );
}
