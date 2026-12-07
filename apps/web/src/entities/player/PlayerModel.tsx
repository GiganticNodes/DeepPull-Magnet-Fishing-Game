import { useParent } from '@playcanvas/react/hooks';
import { Quat, Vec3, type Entity, type GraphNode, type Material } from 'playcanvas';
import { Suspense, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { noteStandIn } from '../../assets/fallback-report.ts';
import { modelAnimations, useSlotModel } from '../../assets/loaders.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { LevelSwitch, finestBounds, levelSwitches } from '../../assets/model-levels.ts';
import { SCAN_ACTION } from '../../chain/scan.ts';
import { useFrame } from '../../engine/host/engine-context.ts';
import { damp } from '../../engine/math/scalar.ts';
import { splitBlendPasses } from '../../engine/scene/blend-passes.ts';
import { useActivityStore } from '../../state/activity-store.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { isBoarding, takeFigureHandoff } from '../../systems/driving/boarding.ts';
import { CAST_ACTION } from '../../systems/fishing-flow.ts';
import { fishingFigureClip } from '../../systems/fishing/figure-clip.ts';
import { poseRopeHold } from '../../systems/fishing/hold-pose.ts';
import { poseThrow } from '../../systems/fishing/throw-pose.ts';
import {
  BOOT_TUCKS,
  disposeTucks,
  tuckableSkins,
  wearTuck,
  type TuckableSkin,
} from '../../systems/player/boot-tuck.ts';
import {
  ARM_BONES,
  poseArmsClear,
  vestArmAngle,
  type ArmBones,
  type ArmSide,
} from '../../systems/player/arm-clearance.ts';
import {
  CROSS_FADE_SECONDS,
  isWalking,
  newestAction,
  selectPlayerClip,
  type PlayerClip,
} from '../../systems/player/player-clips.ts';
import {
  bindSkinnedWearable,
  boneNamed,
  bonesByKey,
  socketRigidWearable,
  wearsVest,
  wornWearables,
  type WornWearable,
} from '../../systems/player/wearables.ts';
import {
  DEEP_ARM_ANGLE,
  nextWetness,
  playerWater,
  waterClip,
} from '../../systems/player/water-state.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { poseRunLean } from '../../systems/player/run-lean.ts';
import { playerJump } from '../../systems/player/jump.ts';
import type { JumpFacts } from '../../systems/player/jump-motion.ts';
import { applyJumpPose, stepJumpMotion } from '../../systems/player/jump-pose.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { playerHands } from './hand-anchor.ts';
import { PlayerAnimator } from './player-animator.ts';
import { playerState } from './player-state.ts';
import { setWet, wetMaterialsOf } from './wet-look.ts';

/** How fast the measured ground speed is smoothed for the gait (walk and jog). */
const SPEED_DAMPING = 12;
/** How fast the vest arm angle follows a change of clip, so the arms never jump. */
const ARM_DAMPING = 8;

/** The figure and what it wears cast shadows, and receive none, as the three meshes did. */
const SHADOWS = { castShadows: true, receiveShadows: false } as const;

// Scratch vectors of the frame loop: frame loops run one at a time.
const WORLD = new Vec3();
const CAMERA = new Vec3();

/** What the physics of the jump says this frame, written in place (`jumpFacts`). */
const JUMP_FACTS: { -readonly [K in keyof JumpFacts]: JumpFacts[K] } = {
  enabled: false,
  phase: 'ground',
  jumped: false,
  fallSpeed: 0,
  grounded: true,
  landSpeed: 0,
  landings: 0,
  windup: 0.1,
  groundSpeed: 0,
};

/**
 * The facts of the jump for the figure's jump pose (`jump-motion.ts`) from `playerJump`. A hop
 * chest deep keeps the wading clips, and a jump pose eases away while boarding a vehicle.
 */
function jumpFacts(enabled: boolean, groundSpeed: number): JumpFacts {
  JUMP_FACTS.enabled = enabled && playerJump.kind !== 'hop' && !isBoarding();
  JUMP_FACTS.phase = playerJump.phase;
  JUMP_FACTS.jumped = playerJump.jumped;
  JUMP_FACTS.fallSpeed = playerJump.fallSpeed;
  JUMP_FACTS.grounded = playerJump.grounded;
  JUMP_FACTS.landSpeed = playerJump.landSpeed;
  JUMP_FACTS.landings = playerJump.landings;
  JUMP_FACTS.windup = playerJump.windup;
  JUMP_FACTS.groundSpeed = groundSpeed;
  return JUMP_FACTS;
}

/** What the figure remembers between frames, on a ref: never React state. */
interface Motion {
  walking: boolean;
  /** The ground speed, smoothed. */
  speed: number;
  /** The vest arm angle now, in radians. */
  armAngle: number;
  /** The upper arms as the clip posed them, before the vest pose of the last frame. */
  readonly clipArms: { readonly left: Quat; readonly right: Quat };
  /** True while the last frame turned the arms for a vest. */
  armsTurned: boolean;
  /** True while the last frame's clip was the idle or the gait (a jump may pose over it). */
  gait: boolean;
}

/** The mounted player model: its own entities, the clips, and the levels of detail. */
interface PlayerModelState {
  readonly root: Entity;
  readonly animator: PlayerAnimator;
  readonly bones: ReturnType<typeof bonesByKey>;
  readonly arms: Readonly<Record<ArmSide, ArmBones>> | undefined;
  readonly levels: LevelSwitch;
  readonly radius: number;
  /** The levels of the worn wearables, switched with the player's. */
  readonly wearableLevels: Set<LevelSwitch>;
  /** The player's skinned meshes in their bind pose, for the boots' trouser tuck. */
  readonly skins: readonly TuckableSkin[];
  /** The materials of the figure and what it wears, darkened below the wet line. */
  readonly wetMaterials: Set<Material>;
  /** True once the model's entities are destroyed: whatever hung on them went with them. */
  disposed: boolean;
}

/** The bones of both arms, or undefined when the model lacks one of them. */
function armBonesOf(bones: ReturnType<typeof bonesByKey>): PlayerModelState['arms'] {
  const pick = (side: ArmSide): ArmBones | undefined => {
    const upper = boneNamed(bones, ARM_BONES[side].upper);
    const lower = boneNamed(bones, ARM_BONES[side].lower);
    return upper === undefined || lower === undefined ? undefined : { upper, lower };
  };
  const left = pick('left');
  const right = pick('right');
  return left === undefined || right === undefined ? undefined : { left, right };
}

/** Lets the figure and what it wears never be culled by their rest bounds. */
function prepareMeshes(root: Entity): void {
  // Rigid blended parts draw in passes like every placed model; skinned parts stay as they are.
  splitBlendPasses(root);
  for (const render of root.findComponents('render')) {
    // A clip moves the arms well outside the rest pose's bounds; one figure is always drawn.
    for (const instance of render.meshInstances) instance.cull = false;
  }
}

/**
 * Fits a copy of a wearable to the player and returns what it hangs on: a skinned wearable is
 * placed by its bones alone, so it hangs under the player's root; a rigid one hangs on its
 * bone. Undefined when it does not fit the loaded player model.
 */
function fitWearable(
  copy: Entity,
  wearable: WornWearable,
  player: PlayerModelState,
): GraphNode | undefined {
  const { fit } = wearable;
  if (fit.kind === 'rigid') return socketRigidWearable(copy, fit, player.bones);
  return bindSkinnedWearable(copy, player.root, player.bones) ? player.root : undefined;
}

/**
 * One worn wearable on the player model: its own copy of the model, bound to the player's
 * bones (skinned) or hung on the head (rigid), switched with the player's level of detail.
 * Renders nothing itself; it adds the copy to the player's entities while it is mounted.
 */
function WornModel({
  wearable,
  player,
}: {
  readonly wearable: WornWearable;
  readonly player: PlayerModelState;
}) {
  const model = useSlotModel(wearable.modelId);

  useLayoutEffect(() => {
    if (model === undefined) return undefined;
    const copy = model.instantiateRenderEntity(SHADOWS);
    const parent = fitWearable(copy, wearable, player);
    if (parent === undefined) {
      if (import.meta.env.DEV) {
        console.warn(`The wearable ${wearable.modelId} does not fit the player model.`);
      }
      copy.destroy();
      return undefined;
    }
    prepareMeshes(copy);
    const levels = new LevelSwitch(copy);
    parent.addChild(copy);
    player.wearableLevels.add(levels);
    for (const material of wetMaterialsOf(copy)) player.wetMaterials.add(material);
    // Boots with a tuck pull the trouser legs in and lift the soles while they are on.
    const tuck = BOOT_TUCKS.get(wearable.cosmeticId);
    const untuck = tuck === undefined ? undefined : wearTuck(player.skins, tuck);
    return () => {
      player.wearableLevels.delete(levels);
      // When the player's entities went first, the copy went with them.
      if (player.disposed) return;
      untuck?.();
      copy.destroy();
    };
  }, [model, wearable, player]);

  return null;
}

/**
 * The player model (A-043) with its clips: idle and walk follow the on foot rig, the fishing
 * clips follow the player's own cast and scan transactions, and the reaction follows the
 * decrypted result. Worn hats, vests, and boots from the public equipped word go on the same
 * skeleton. Until it is placed nothing shows. With `direction`, the figure plays what it
 * says instead (the driver in a vehicle).
 */
function LoadedPlayerModel({ direction }: Pick<PlayerModelProps, 'direction'>) {
  const loaded = useSlotModel('player');
  const parent = useParent();
  const reducedMotion = useReducedMotion();
  const equipped = useWorldStore((state) => state.cosmeticsEquipped);
  const worn = useMemo(() => wornWearables(equipped), [equipped]);
  const vest = wearsVest(worn);
  const [model, setModel] = useState<PlayerModelState | undefined>(undefined);
  // The main figure's hands hold the fishing gear; the driver figure's hold the wheel.
  const holdsGear = direction === undefined;

  // Each mount gets its own entities, made in an effect so StrictMode's second mount builds a
  // fresh set; the loaded container stays untouched for the loader's cache.
  useLayoutEffect(() => {
    if (loaded === undefined) {
      // The file failed to load: nothing is drawn, and the stand-in check lists the slot.
      noteStandIn('player', 'failed');
      return undefined;
    }
    const root = loaded.instantiateRenderEntity(SHADOWS);
    prepareMeshes(root);
    const bones = bonesByKey(root);
    // Measured now, while the skeleton still stands in its rest pose.
    const skins = tuckableSkins(root);
    const state: PlayerModelState = {
      root,
      animator: new PlayerAnimator(root, modelAnimations(loaded)),
      bones,
      arms: armBonesOf(bones),
      levels: new LevelSwitch(root),
      radius: finestBounds(root).radius,
      wearableLevels: new Set(),
      skins,
      wetMaterials: new Set(wetMaterialsOf(root)),
      disposed: false,
    };
    parent.addChild(root);
    setModel(state);
    if (holdsGear) {
      playerHands.right = boneNamed(bones, 'mixamorig:RightHand');
      playerHands.left = boneNamed(bones, 'mixamorig:LeftHand');
      playerHands.rightKnuckle = boneNamed(bones, 'mixamorig:RightHandMiddle1');
      playerHands.leftKnuckle = boneNamed(bones, 'mixamorig:LeftHandMiddle1');
    }
    return () => {
      if (holdsGear) {
        playerHands.right = undefined;
        playerHands.left = undefined;
        playerHands.rightKnuckle = undefined;
        playerHands.leftKnuckle = undefined;
      }
      setModel(undefined);
      state.disposed = true;
      state.animator.dispose();
      root.destroy();
      disposeTucks(skins);
    };
  }, [loaded, parent, holdsGear]);

  const motionRef = useRef<Motion>({
    walking: false,
    speed: 0,
    armAngle: 0,
    clipArms: { left: new Quat(), right: new Quat() },
    armsTurned: false,
    gait: true,
  });

  useFrame(({ camera }, delta) => {
    if (model === undefined) return;
    if (direction === undefined ? !playerState.onFoot : !direction.active) return;
    const { animator, arms } = model;
    const motion = motionRef.current;

    // The clip for this frame.
    const groundSpeed = direction?.groundSpeed ?? playerState.speed;
    motion.speed = damp(motion.speed, groundSpeed, SPEED_DAMPING, delta);
    // On foot the jump (`jump-motion.ts`, `jump-pose.ts`) follows the physics of the body: read
    // before the clip is chosen, since a jump keeps the clip it began on (the idle or the gait).
    // A swimmer or a climber never jumps; a wade or the shallows jump like dry land (bug 137).
    const footed = playerWater.mode !== 'swim' && playerWater.climbSeconds < 0;
    const jump =
      direction === undefined
        ? stepJumpMotion(model.root, jumpFacts(footed && motion.gait, groundSpeed), delta)
        : undefined;
    motion.walking = jump?.gaitBase ?? isWalking(groundSpeed, motion.walking);
    const { activities } = useActivityStore.getState();
    const current = usePlayerStore.getState().currentCast;
    const clip =
      direction?.clip ??
      selectPlayerClip({
        walking: motion.walking,
        cast: newestAction(activities, CAST_ACTION),
        castTool: current?.toolClass,
        castView: current?.view,
        scan: newestAction(activities, SCAN_ACTION),
        now: Date.now(),
        fishing: fishingFigureClip(performance.now()),
      });
    const gait = clip === 'walk' || clip === 'idle';
    motion.gait = gait;
    // In the water the figure wades, swims, and climbs out instead of walking or standing; a jump
    // out of the water keeps the idle or the gait from its wind-up to its touchdown.
    const water =
      direction === undefined &&
      jump?.gaitBase === undefined &&
      (playerWater.mode === 'swim' || gait)
        ? waterClip(
            playerWater.mode,
            playerWater.climbSeconds >= 0,
            groundSpeed,
            playerWater.running,
          )
        : undefined;
    // Standing up out of the vehicle, the figure starts from the driver figure's last pose for a
    // frame and blends from it into its own clip (`figureHandoff`).
    const handoff = direction === undefined ? takeFigureHandoff() : undefined;
    if (handoff !== undefined) {
      animator.play(handoff.clip, 0);
      animator.seek(handoff.clip, handoff.time);
    } else {
      animator.play(water?.clip ?? clip, direction?.fade ?? CROSS_FADE_SECONDS);
    }
    if (direction !== undefined && direction.clipTime >= 0) animator.seek(clip, direction.clipTime);
    if (water?.clip === 'climb_out') {
      animator.seek('climb_out', playerWater.climbSeconds);
    } else if (water !== undefined) {
      animator.setTimeScale(
        water.clip,
        reducedMotion && water.clip === 'swim_idle' ? 0.5 : water.timeScale,
      );
    }
    // Clothes stay dark below the water line a while; they dry on in the driver's seat too.
    if (direction !== undefined) {
      playerWater.wetness = nextWetness(playerWater.wetness, 'dry', 0, delta);
    }
    setWet(model.wetMaterials, model.root.getPosition().y, playerWater.wetness);
    // The walk hands over to the jog by the ground speed, the feet planted at every speed.
    animator.setGait(motion.speed);
    // With less motion asked for, the standing figure holds still instead of breathing.
    animator.setTimeScale('idle', reducedMotion ? 0 : 1);
    // In the air of a running jump the stride holds (`jump-motion.ts`).
    animator.holdGait(jump?.holdGait === true);

    // The clip poses the skeleton. The vest pose of the last frame is taken back first, so an
    // arm that a clip does not key never turns further frame by frame.
    if (arms !== undefined && motion.armsTurned) {
      arms.left.upper.setLocalRotation(motion.clipArms.left);
      arms.right.upper.setLocalRotation(motion.clipArms.right);
    }
    animator.update(delta);

    // While a vest is worn the upper arms turn away from it, after the clip.
    motion.armsTurned = false;
    if (arms !== undefined) {
      // In water to the hips the arms are held up and out a little over it, for balance.
      const deep = direction === undefined && playerWater.mode === 'deep' ? DEEP_ARM_ANGLE : 0;
      const target = Math.max(deep, vestArmAngle(animator.current ?? clip, vest));
      motion.armAngle = reducedMotion ? target : damp(motion.armAngle, target, ARM_DAMPING, delta);
      if (motion.armAngle > 1e-4) {
        motion.clipArms.left.copy(arms.left.upper.getLocalRotation());
        motion.clipArms.right.copy(arms.right.upper.getLocalRotation());
        poseArmsClear(model.root, arms, motion.armAngle);
        motion.armsTurned = true;
      }
    }
    // On foot the gait leans into turns and tips with a start or a stop (`run-lean.ts`).
    if (direction === undefined) {
      const gait = animator.current === 'walk' && playerWater.mode !== 'swim';
      poseRunLean(model.root, motion.speed, playerState.heading, delta, gait && !reducedMotion);
      // The jump over the clip: the crouch, the push, the legs in the air, and the landing.
      if (jump !== undefined) applyJumpPose(model.root, jump);
      // The angler's hands on the rope (`hold-pose.ts`), then the throw and follow-through over
      // them (`throw-pose.ts`).
      const nowMs = performance.now();
      poseRopeHold(model.root, nowMs, reducedMotion);
      poseThrow(model.root, nowMs);
    }

    // One level of detail at a time, by the distance from the camera (ADR 0008).
    WORLD.copy(model.root.getPosition());
    CAMERA.copy(camera.getPosition());
    const distance = CAMERA.distance(WORLD);
    const switches = levelSwitches(
      model.radius,
      QUALITY_PRESETS[useWorldStore.getState().quality].lodDistances,
    );
    model.levels.update(distance, switches);
    for (const levels of model.wearableLevels) levels.update(distance, switches);
  });

  if (model === undefined) return null;
  return (
    <>
      {worn.map((wearable) =>
        modelSlotOf(wearable.modelId).available ? (
          <Suspense key={wearable.modelId} fallback={null}>
            <WornModel wearable={wearable} player={model} />
          </Suspense>
        ) : null,
      )}
    </>
  );
}

/**
 * What a figure plays when something other than the on foot rig moves it (the driver getting in,
 * seated, and getting out), read every frame.
 */
export interface FigureDirection {
  /** False while the figure is not shown: its clips hold. */
  active: boolean;
  clip: PlayerClip;
  /** The ground speed of a walk, in meters per second. */
  groundSpeed: number;
  /** Seconds into the clip to pose it at, by the director's clock; -1 lets it play on its own. */
  clipTime: number;
  /** Seconds the switch to `clip` fades over; undefined for the usual cross-fade. */
  fade?: number | undefined;
}

export interface PlayerModelProps {
  readonly fallback: ReactNode;
  /** Plays these clips instead of following the on foot rig and the player's actions. */
  readonly direction?: FigureDirection | undefined;
}

/**
 * The player's figure on foot: the animated player model once the asset pipeline shipped it,
 * and the primitive placeholder (`fallback`) only while the asset pipeline has shipped no file
 * for it. While the file loads nothing is drawn: the loading screen covers the start.
 */
export function PlayerModel({ fallback, direction }: PlayerModelProps) {
  if (!modelSlotOf('player').available) return fallback;
  return (
    <Suspense fallback={null}>
      <LoadedPlayerModel direction={direction} />
    </Suspense>
  );
}
