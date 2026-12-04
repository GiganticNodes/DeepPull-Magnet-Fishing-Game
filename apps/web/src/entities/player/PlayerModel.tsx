import { useParent } from '@playcanvas/react/hooks';
import { Quat, Vec3, type Entity, type GraphNode } from 'playcanvas';
import { Suspense, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { modelAnimations, useSlotModel } from '../../assets/loaders.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { LevelSwitch, finestBounds, levelSwitches } from '../../assets/model-levels.ts';
import { SCAN_ACTION } from '../../chain/scan.ts';
import { useFrame } from '../../engine/host/engine-context.ts';
import { damp } from '../../engine/math/scalar.ts';
import { useActivityStore } from '../../state/activity-store.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { CAST_ACTION } from '../../systems/fishing-flow.ts';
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
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { PlayerAnimator } from './player-animator.ts';
import { playerState } from './player-state.ts';

/** How fast the measured ground speed is smoothed for the gait (walk and jog). */
const SPEED_DAMPING = 12;
/** How fast the vest arm angle follows a change of clip, so the arms never jump. */
const ARM_DAMPING = 8;

/** The figure and what it wears cast shadows, and receive none, as the three meshes did. */
const SHADOWS = { castShadows: true, receiveShadows: false } as const;

// Scratch vectors of the frame loop: frame loops run one at a time.
const WORLD = new Vec3();
const CAMERA = new Vec3();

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
 * skeleton. Until the file loads, `fallback` shows.
 */
function LoadedPlayerModel({ fallback }: { readonly fallback: ReactNode }) {
  const loaded = useSlotModel('player');
  const parent = useParent();
  const reducedMotion = useReducedMotion();
  const equipped = useWorldStore((state) => state.cosmeticsEquipped);
  const worn = useMemo(() => wornWearables(equipped), [equipped]);
  const vest = wearsVest(worn);
  const [model, setModel] = useState<PlayerModelState | undefined>(undefined);

  // Each mount gets its own entities, made in an effect so StrictMode's second mount builds a
  // fresh set; the loaded container stays untouched for the loader's cache.
  useLayoutEffect(() => {
    if (loaded === undefined) return undefined;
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
      disposed: false,
    };
    parent.addChild(root);
    setModel(state);
    return () => {
      setModel(undefined);
      state.disposed = true;
      state.animator.dispose();
      root.destroy();
      disposeTucks(skins);
    };
  }, [loaded, parent]);

  const motionRef = useRef<Motion>({
    walking: false,
    speed: 0,
    armAngle: 0,
    clipArms: { left: new Quat(), right: new Quat() },
    armsTurned: false,
  });

  useFrame(({ camera }, delta) => {
    if (model === undefined || !playerState.onFoot) return;
    const { animator, arms } = model;
    const motion = motionRef.current;

    // The clip for this frame.
    motion.speed = damp(motion.speed, playerState.speed, SPEED_DAMPING, delta);
    motion.walking = isWalking(playerState.speed, motion.walking);
    const { activities } = useActivityStore.getState();
    const current = usePlayerStore.getState().currentCast;
    const clip = selectPlayerClip({
      walking: motion.walking,
      cast: newestAction(activities, CAST_ACTION),
      castTool: current?.toolClass,
      castView: current?.view,
      scan: newestAction(activities, SCAN_ACTION),
      now: Date.now(),
    });
    animator.play(clip, CROSS_FADE_SECONDS);
    // The walk hands over to the jog by the ground speed, the feet planted at every speed.
    animator.setGait(motion.speed);
    // With less motion asked for, the standing figure holds still instead of breathing.
    animator.setTimeScale('idle', reducedMotion ? 0 : 1);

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
      const target = vestArmAngle(animator.current ?? clip, vest);
      motion.armAngle = reducedMotion ? target : damp(motion.armAngle, target, ARM_DAMPING, delta);
      if (motion.armAngle > 1e-4) {
        motion.clipArms.left.copy(arms.left.upper.getLocalRotation());
        motion.clipArms.right.copy(arms.right.upper.getLocalRotation());
        poseArmsClear(model.root, arms, motion.armAngle);
        motion.armsTurned = true;
      }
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

  if (model === undefined) return fallback;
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
 * The player's figure on foot: the animated player model once the asset pipeline shipped it,
 * and the primitive placeholder (`fallback`) before that and while it loads.
 */
export function PlayerModel({ fallback }: { readonly fallback: ReactNode }) {
  if (!modelSlotOf('player').available) return fallback;
  return (
    <Suspense fallback={fallback}>
      <LoadedPlayerModel fallback={fallback} />
    </Suspense>
  );
}
