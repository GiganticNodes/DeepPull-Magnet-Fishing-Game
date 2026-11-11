import { useMemo } from 'react';
import { Mesh, type BufferGeometry, type Material, type Object3D } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { useSlotModel } from '../../assets/loaders.ts';
import type { ModelSlotId } from '../../assets/manifest.ts';

/**
 * The geometry and material of a model slot, for instancing (open world plan ruling 6): every
 * mesh of the model merged into one geometry in the model's frame, and the first material.
 * Undefined while the slot has no file, so the caller keeps its placeholder. Suspends while an
 * available file loads.
 */
export interface SlotMesh {
  readonly geometry: BufferGeometry;
  readonly material: Material;
}

function meshOf(scene: Object3D): SlotMesh | undefined {
  scene.updateMatrixWorld(true);
  const geometries: BufferGeometry[] = [];
  let material: Material | undefined;
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const source = object.geometry as BufferGeometry;
    const placed = source.clone().applyMatrix4(object.matrixWorld);
    geometries.push(placed.index === null ? placed : placed.toNonIndexed());
    const own = object.material as Material | readonly Material[];
    material ??= Array.isArray(own) ? own[0] : (own as Material);
  });
  const first = geometries[0];
  if (first === undefined || material === undefined) return undefined;
  // Meshes with different attributes cannot merge: the first mesh then stands for the model.
  // `mergeGeometries` returns null at runtime when the attributes differ, whatever its types say.
  const merged =
    geometries.length === 1 ? first : (mergeGeometries(geometries, false) as BufferGeometry | null);
  return { geometry: merged ?? first, material };
}

export function useSlotMesh(id: ModelSlotId): SlotMesh | undefined {
  const gltf = useSlotModel(id);
  return useMemo(() => (gltf === undefined ? undefined : meshOf(gltf.scene)), [gltf]);
}
