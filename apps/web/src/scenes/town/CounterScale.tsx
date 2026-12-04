import { useFrame } from '@react-three/fiber';
import { Suspense, useEffect, useMemo } from 'react';
import { AnimationMixer, LoopRepeat, Mesh, Vector3 } from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';

import { useSlotModel } from '../../assets/loaders.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { LevelSwitch, finestBounds, levelSwitches } from '../../assets/model-levels.ts';
import { CHARACTER_POSES } from '../../entities/characters/roster.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { merchantClock, useMerchantStore } from '../../state/merchant-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { counterScalePose, scaleClipAt } from '../../systems/town/counter-scale.ts';

/** Farther than this from the player the needle rests without moving, in meters. */
const ANIMATE_METERS = 45;

// Scratch vector of the frame loop.
const WORLD = new Vector3();

function LoadedCounterScale() {
  const gltf = useSlotModel('counter-scale');
  const pose = useMemo(() => counterScalePose(CHARACTER_POSES.merchant), []);
  const model = useMemo(() => {
    if (gltf === undefined) return undefined;
    const scene = clone(gltf.scene);
    scene.traverse((object) => {
      if (object instanceof Mesh) object.castShadow = true;
    });
    const mixer = new AnimationMixer(scene);
    const clip = (name: string) => gltf.animations.find((candidate) => candidate.name === name);
    const idleClip = clip('idle');
    const weighClip = clip('weigh');
    const idle = idleClip === undefined ? undefined : mixer.clipAction(idleClip);
    const weigh = weighClip === undefined ? undefined : mixer.clipAction(weighClip);
    idle?.setLoop(LoopRepeat, Infinity).play();
    // The weigh is set to the merchant's time every frame instead of running on its own.
    if (weigh !== undefined) {
      weigh.timeScale = 0;
      weigh.setEffectiveWeight(0);
      weigh.play();
    }
    return {
      scene,
      mixer,
      idle,
      weigh,
      levels: new LevelSwitch(scene),
      radius: finestBounds(scene).radius,
    };
  }, [gltf]);

  useEffect(
    () => () => {
      model?.mixer.stopAllAction();
    },
    [model],
  );

  useFrame(({ camera }, delta) => {
    if (model === undefined) return;
    model.scene.getWorldPosition(WORLD);
    const { lodDistances } = QUALITY_PRESETS[useWorldStore.getState().quality];
    model.levels.update(
      camera.position.distanceTo(WORLD),
      levelSwitches(model.radius, lodDistances),
    );
    const near =
      playerState.onFoot &&
      Math.hypot(playerState.x - pose.x, playerState.z - pose.z) < ANIMATE_METERS;
    if (!near) return;
    // The needle weighs while the merchant does, at his time into the clip; it rests otherwise.
    const state = scaleClipAt(useMerchantStore.getState().weighStartedAt, merchantClock());
    const weighing = state.clip === 'weigh' && model.weigh !== undefined;
    if (model.weigh !== undefined) {
      model.weigh.setEffectiveWeight(weighing ? 1 : 0);
      if (state.clip === 'weigh') model.weigh.time = state.time;
    }
    model.idle?.setEffectiveWeight(weighing ? 0 : 1);
    model.mixer.update(delta);
  });

  if (model === undefined) return null;
  return (
    <group position={[pose.x, pose.y, pose.z]} rotation-y={pose.heading}>
      <primitive object={model.scene} />
    </group>
  );
}

/**
 * The counter scale on the merchant's counter (C-204), standing where the asset lane measured
 * it against the merchant's weigh, its needle in step with his `weigh` clip
 * (`useMerchantStore`). Nothing shows until the asset pipeline shipped its file.
 */
export function CounterScale() {
  if (!modelSlotOf('counter-scale').available) return null;
  return (
    <Suspense fallback={null}>
      <LoadedCounterScale />
    </Suspense>
  );
}
