import { useFrame } from '@react-three/fiber';
import { Suspense, useEffect, useMemo } from 'react';

import { useSlotModel } from '../../assets/loaders.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { finestBounds, modelLevels } from '../../assets/model-levels.ts';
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
import { LevelInstances, poseMatrix, type InstancePose } from '../lake/level-instances.ts';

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
  const gltf = useSlotModel(HALL_MODULE_SLOTS[module]);
  const batch = useMemo(
    () =>
      gltf === undefined
        ? undefined
        : new LevelInstances(
            `museum-${module}`,
            modelLevels(gltf.scene),
            poses,
            finestBounds(gltf.scene).radius,
          ),
    [gltf, module, poses],
  );
  useEffect(
    () => () => {
      batch?.dispose();
    },
    [batch],
  );
  useFrame(({ camera }) => {
    if (batch === undefined) return;
    const preset = QUALITY_PRESETS[useWorldStore.getState().quality];
    const { x, y, z } = camera.position;
    batch.update(x, y, z, preset.lodDistances, shadowCastDistance(preset));
  });
  return batch === undefined ? null : <primitive object={batch.group} />;
}

/**
 * The museum hall assembled from its modules (`museumHallLayout`): the walls, the doorway, and
 * the columns, each module type one set of instanced batches. Mount it in the museum interior
 * scene; nothing mounts it yet, because the museum is a panel of the game board today. A module
 * whose model the asset pipeline has not shipped is left out.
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
