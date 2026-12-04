import { useMemo } from 'react';
import type { BufferGeometry, Material, Object3D } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { useSlotModel } from '../../assets/loaders.ts';
import type { ModelSlotId } from '../../assets/manifest.ts';
import { modelLevels } from '../../assets/model-levels.ts';

/**
 * The geometry and material of a model slot, for instancing (open world plan ruling 6): one
 * geometry per level of detail, finest first, each with every mesh of that level baked into the
 * model's frame (as floats, so the quantized positions of the pipeline never clamp), and the
 * material of the finest level. Undefined while the slot has no file, so the caller keeps its
 * placeholder. Suspends while an available file loads.
 */
export interface SlotMesh {
  readonly levels: readonly BufferGeometry[];
  readonly material: Material;
}

export function meshOf(scene: Object3D): SlotMesh | undefined {
  const levels: BufferGeometry[] = [];
  let material: Material | undefined;
  for (const level of modelLevels(scene)) {
    const first = level.parts[0];
    if (first === undefined) continue;
    material ??= first.material;
    // Meshes with different attributes cannot merge: the first mesh then stands for the level.
    // `mergeGeometries` returns null at runtime when the attributes differ, whatever its types say.
    const merged =
      level.parts.length === 1
        ? first.geometry
        : (mergeGeometries(
            level.parts.map((part) => part.geometry),
            false,
          ) as BufferGeometry | null);
    levels.push(merged ?? first.geometry);
  }
  return material === undefined || levels.length === 0 ? undefined : { levels, material };
}

export function useSlotMesh(id: ModelSlotId): SlotMesh | undefined {
  const gltf = useSlotModel(id);
  return useMemo(() => (gltf === undefined ? undefined : meshOf(gltf.scene)), [gltf]);
}
