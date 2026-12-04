import { useFrame } from '@react-three/fiber';
import { Suspense, useMemo, type ReactNode } from 'react';
import { Vector3 } from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';

import { useWorldStore } from '../state/world-store.ts';
import { QUALITY_PRESETS } from '../systems/quality.ts';
import { useSlotModel } from './loaders.ts';
import { modelSlotOf, type ModelSlotId } from './manifest.ts';
import { LevelSwitch, finestBounds, levelSwitches } from './model-levels.ts';

export interface ModelSlotProps {
  readonly id: ModelSlotId;
  /** The primitive placeholder, shown while the slot has no file or while the file loads. */
  readonly children: ReactNode;
}

// Scratch vector of the level choice: frame loops run one at a time.
const WORLD = new Vector3();

function LoadedModel({ id, children }: ModelSlotProps) {
  const gltf = useSlotModel(id);
  // Each mount gets its own copy: one object can only hang in one place of the scene.
  const model = useMemo(() => {
    if (gltf === undefined) return undefined;
    const scene = clone(gltf.scene);
    const bounds = finestBounds(scene);
    return { scene, levels: new LevelSwitch(scene), radius: bounds.radius };
  }, [gltf]);

  // One level of detail at a time, by the distance from the camera (ADR 0008).
  useFrame(({ camera }) => {
    if (model === undefined || model.levels.count === 0) return;
    model.scene.getWorldPosition(WORLD);
    const { lodDistances } = QUALITY_PRESETS[useWorldStore.getState().quality];
    model.levels.update(
      camera.position.distanceTo(WORLD),
      levelSwitches(model.radius, lodDistances),
    );
  });

  return model === undefined ? children : <primitive object={model.scene} />;
}

/**
 * A model of the manifest in the scene, or its placeholder (open world plan ruling 6). Use it
 * for single models; repeated props take the geometry of `useSlotMesh` into instancing. A model
 * with levels of detail shows one level, chosen by its distance from the camera.
 */
export function ModelSlot({ id, children }: ModelSlotProps) {
  if (!modelSlotOf(id).available) return children;
  return (
    <Suspense fallback={children}>
      <LoadedModel id={id}>{children}</LoadedModel>
    </Suspense>
  );
}
