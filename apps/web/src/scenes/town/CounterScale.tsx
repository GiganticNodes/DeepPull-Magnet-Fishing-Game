import { useParent } from '@playcanvas/react/hooks';
import { Vec3, type AnimClip, type Entity } from 'playcanvas';
import { Suspense, useLayoutEffect, useMemo, useState } from 'react';

import { modelTracks, useSlotModel } from '../../assets/loaders.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { LevelSwitch, finestBounds, levelSwitches } from '../../assets/model-levels.ts';
import { useFrame } from '../../engine/host/engine-context.ts';
import { splitBlendPasses } from '../../engine/scene/blend-passes.ts';
import { Group } from '../../engine/scene/Group.tsx';
import { ModelAnimator } from '../../entities/characters/model-animator.ts';
import { CHARACTER_POSES } from '../../entities/characters/roster.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { merchantClock, useMerchantStore } from '../../state/merchant-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { counterScalePose, scaleClipAt } from '../../systems/town/counter-scale.ts';

/** Farther than this from the player the needle rests without moving, in meters. */
const ANIMATE_METERS = 45;

// Scratch vectors of the frame loop.
const WORLD = new Vec3();
const CAMERA = new Vec3();

/** The scale as placed: its entity tree, its clips, and its levels of detail. */
interface PlacedScale {
  readonly root: Entity;
  readonly animator: ModelAnimator;
  readonly idle: AnimClip | undefined;
  readonly weigh: AnimClip | undefined;
  readonly levels: LevelSwitch;
  readonly radius: number;
}

function LoadedCounterScale() {
  const model = useSlotModel('counter-scale');
  const parent = useParent();
  const [placed, setPlaced] = useState<PlacedScale | undefined>(undefined);

  useLayoutEffect(() => {
    if (model === undefined) return undefined;
    // Every mesh casts a shadow, as three's traverse set it; none receives one.
    const root = model.instantiateRenderEntity({ castShadows: true, receiveShadows: false });
    splitBlendPasses(root);
    parent.addChild(root);
    const animator = new ModelAnimator(root, modelTracks(model));
    const idle = animator.play('idle', { loop: true });
    // The weigh is set to the merchant's time every frame instead of running on its own.
    const weigh = animator.play('weigh', { speed: 0, weight: 0 });
    setPlaced({
      root,
      animator,
      idle,
      weigh,
      levels: new LevelSwitch(root),
      radius: finestBounds(root).radius,
    });
    return () => {
      setPlaced(undefined);
      animator.destroy();
      root.destroy();
    };
  }, [model, parent]);

  useFrame(({ camera }, delta) => {
    if (placed === undefined) return;
    WORLD.copy(placed.root.getPosition());
    CAMERA.copy(camera.getPosition());
    const { lodDistances } = QUALITY_PRESETS[useWorldStore.getState().quality];
    placed.levels.update(CAMERA.distance(WORLD), levelSwitches(placed.radius, lodDistances));
    const pose = counterScalePose(CHARACTER_POSES.merchant);
    const near =
      playerState.onFoot &&
      Math.hypot(playerState.x - pose.x, playerState.z - pose.z) < ANIMATE_METERS;
    if (!near) return;
    // The needle weighs while the merchant does, at his time into the clip; it rests otherwise.
    const state = scaleClipAt(useMerchantStore.getState().weighStartedAt, merchantClock());
    const weighing = state.clip === 'weigh' && placed.weigh !== undefined;
    if (placed.weigh !== undefined) {
      placed.weigh.blendWeight = weighing ? 1 : 0;
      if (state.clip === 'weigh') placed.weigh.time = state.time;
    }
    if (placed.idle !== undefined) placed.idle.blendWeight = weighing ? 0 : 1;
    placed.animator.update(delta);
  });

  return null;
}

/**
 * The counter scale on the merchant's counter (C-204), standing where the asset lane measured
 * it against the merchant's weigh, its needle in step with his `weigh` clip
 * (`useMerchantStore`). Nothing shows until the asset pipeline shipped its file.
 */
export function CounterScale() {
  const pose = useMemo(() => counterScalePose(CHARACTER_POSES.merchant), []);
  if (!modelSlotOf('counter-scale').available) return null;
  return (
    <Group name="counter-scale" position={[pose.x, pose.y, pose.z]} rotation={[0, pose.heading, 0]}>
      <Suspense fallback={null}>
        <LoadedCounterScale />
      </Suspense>
    </Group>
  );
}
