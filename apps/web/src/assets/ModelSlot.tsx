import { useParent } from '@playcanvas/react/hooks';
import { Vec3, type Entity } from 'playcanvas';
import { Suspense, useLayoutEffect, useState, type ReactNode } from 'react';

import { useFrame } from '../engine/host/engine-context.ts';
import { splitTwoSidedBlend } from '../engine/scene/blend-passes.ts';
import { useWorldStore } from '../state/world-store.ts';
import { QUALITY_PRESETS } from '../systems/quality.ts';
import { useSlotModel } from './loaders.ts';
import { modelSlotOf, type ModelSlotId } from './manifest.ts';
import { LevelSwitch, finestBounds, levelSwitches } from './model-levels.ts';

export interface ModelSlotProps {
  readonly id: ModelSlotId;
  /**
   * Whether the model casts shadows. Off by default, as three's meshes were: the placements that
   * cast shadows say so.
   */
  readonly castShadows?: boolean;
  /** Whether the model receives shadows. Off by default, as three's meshes were. */
  readonly receiveShadows?: boolean;
  /** The primitive placeholder, shown while the slot has no file or while the file loads. */
  readonly children: ReactNode;
}

/** One placement of a loaded model: its entity tree and its levels of detail. */
interface Placement {
  readonly root: Entity;
  readonly levels: LevelSwitch;
  readonly radius: number;
}

// Scratch vectors of the level choice: frame callbacks run one at a time.
const MODEL = new Vec3();
const CAMERA = new Vec3();

function LoadedModel({
  id,
  castShadows = false,
  receiveShadows = false,
  children,
}: ModelSlotProps) {
  const model = useSlotModel(id);
  const parent = useParent();
  const [placement, setPlacement] = useState<Placement | undefined>(undefined);

  // Each mount gets its own entity tree: one entity can only hang in one place of the scene. It
  // is made in an effect, not during render, so StrictMode's second mount builds a fresh one.
  useLayoutEffect(() => {
    if (model === undefined) return undefined;
    const root = model.instantiateRenderEntity({ castShadows, receiveShadows });
    // Blended two sided parts (vehicle glass) draw back faces, then front faces, as in three.
    splitTwoSidedBlend(root);
    parent.addChild(root);
    setPlacement({ root, levels: new LevelSwitch(root), radius: finestBounds(root).radius });
    return () => {
      setPlacement(undefined);
      root.destroy();
    };
  }, [model, parent, castShadows, receiveShadows]);

  // One level of detail at a time, by the distance from the camera (ADR 0008).
  useFrame(({ camera }) => {
    if (placement === undefined || placement.levels.count === 0) return;
    MODEL.copy(placement.root.getPosition());
    CAMERA.copy(camera.getPosition());
    const { lodDistances } = QUALITY_PRESETS[useWorldStore.getState().quality];
    placement.levels.update(CAMERA.distance(MODEL), levelSwitches(placement.radius, lodDistances));
  });

  return placement === undefined ? children : null;
}

/**
 * A model of the manifest under the parent entity, or its placeholder (open world plan ruling
 * 6). Use it for single models; repeated props take the meshes of `modelLevels` into instancing.
 * A model with levels of detail shows one level, chosen by its distance from the camera.
 */
export function ModelSlot({ id, children, ...shadows }: ModelSlotProps) {
  if (!modelSlotOf(id).available) return children;
  return (
    <Suspense fallback={children}>
      <LoadedModel id={id} {...shadows}>
        {children}
      </LoadedModel>
    </Suspense>
  );
}
