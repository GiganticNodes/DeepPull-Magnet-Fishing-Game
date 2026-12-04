import { useParent } from '@playcanvas/react/hooks';
import { Suspense, useLayoutEffect, useMemo, useState } from 'react';

import { useSlotModel } from '../../assets/loaders.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { finestBounds, modelLevels } from '../../assets/model-levels.ts';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { useWorldStore } from '../../state/world-store.ts';
import {
  HALL_MODULE_SLOTS,
  MUSEUM_HALL,
  museumHallLayout,
  piecesOf,
  placeHall,
  type HallModule,
  type HallShape,
} from '../../systems/museum/hall-layout.ts';
import { QUALITY_PRESETS, shadowCastDistance } from '../../systems/quality.ts';
import type { Pose } from '../../systems/world-layout.ts';
import {
  LevelInstances,
  destroyLevels,
  poseMatrix,
  type InstancePose,
} from '../lake/level-instances.ts';

export interface MuseumHallProps {
  /** Where the middle of the hall's floor stands, and which way its entrance looks in. */
  readonly origin: Pose;
  /** Height of the floor. */
  readonly floorY?: number;
  readonly shape?: HallShape;
}

/** Every copy of one module of the hall as instanced batches, one per level of detail. */
function ModuleBatch({
  module,
  poses,
}: {
  readonly module: HallModule;
  readonly poses: readonly InstancePose[];
}) {
  const model = useSlotModel(HALL_MODULE_SLOTS[module]);
  const { app } = useEngine();
  const parent = useParent();
  const [batch, setBatch] = useState<LevelInstances | undefined>(undefined);
  // The batches are made in an effect, so StrictMode's second mount builds fresh ones.
  useLayoutEffect(() => {
    if (model === undefined) return undefined;
    const probe = model.instantiateRenderEntity();
    const levels = modelLevels(app.graphicsDevice, probe);
    const radius = finestBounds(probe).radius;
    probe.destroy();
    const made = new LevelInstances(app, `museum-${module}`, levels, poses, radius);
    parent.addChild(made.group);
    setBatch(made);
    return () => {
      setBatch(undefined);
      made.dispose();
      destroyLevels(levels);
    };
  }, [app, parent, model, module, poses]);
  useFrame(({ camera }) => {
    if (batch === undefined) return;
    const preset = QUALITY_PRESETS[useWorldStore.getState().quality];
    const { x, y, z } = camera.getPosition();
    batch.update(x, y, z, preset.lodDistances, shadowCastDistance(preset));
  });
  return null;
}

/**
 * The museum hall assembled from its modules (`museumHallLayout`): the walls, the doorway, and
 * the columns, each module type one set of instanced batches. Mount it in the museum interior
 * scene; nothing mounts it yet, because the museum is a panel of the game board today. A module
 * whose model the asset pipeline has not shipped is left out. The batches draw at world
 * matrices, so mount it under an entity at the world origin.
 */
export function MuseumHall({ origin, floorY = 0, shape = MUSEUM_HALL }: MuseumHallProps) {
  const poses = useMemo(() => {
    const placed = placeHall(museumHallLayout(shape), origin);
    const of = (module: HallModule): readonly InstancePose[] =>
      piecesOf(placed, module).map((piece) => ({
        matrix: poseMatrix(piece.x, floorY, piece.z, piece.heading, 1),
        x: piece.x,
        y: floorY,
        z: piece.z,
        scale: 1,
      }));
    return { wall: of('wall'), doorway: of('doorway'), column: of('column') };
  }, [origin, floorY, shape]);

  return (
    <>
      {(Object.keys(poses) as HallModule[]).map((module) =>
        modelSlotOf(HALL_MODULE_SLOTS[module]).available ? (
          <Suspense key={module} fallback={null}>
            <ModuleBatch module={module} poses={poses[module]} />
          </Suspense>
        ) : null,
      )}
    </>
  );
}
