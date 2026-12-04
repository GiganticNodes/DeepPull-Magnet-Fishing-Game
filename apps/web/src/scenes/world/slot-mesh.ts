import { Mesh, type GraphicsDevice, type Material } from 'playcanvas';

import { useEngine } from '../../engine/host/engine-context.ts';
import { useSlotModel, type LoadedModel } from '../../assets/loaders.ts';
import type { ModelSlotId } from '../../assets/manifest.ts';
import { floatStream, loadedModelLevels } from '../../assets/model-levels.ts';

/**
 * The meshes and material of a model slot, for instancing (open world plan ruling 6): one mesh
 * per level of detail, finest first, each with every mesh of that level baked into the model's
 * frame (as floats, so the quantized positions of the pipeline never clamp), and the material
 * of the finest level. Undefined while the slot has no file, so the caller keeps its
 * placeholder. Suspends while an available file loads.
 */
export interface SlotMesh {
  /** One mesh per level. Each holds a reference of its own: instances never destroy it. */
  readonly levels: readonly Mesh[];
  readonly material: Material;
}

/** The vertex streams of a mesh as `semantic:components`, in order. */
function layoutOf(mesh: Mesh): string {
  return mesh.vertexBuffer
    .getFormat()
    .elements.map((element) => `${element.name}:${element.numComponents}`)
    .join(',');
}

function isIndexed(mesh: Mesh): boolean {
  return mesh.primitive[0]?.indexed === true;
}

/**
 * The meshes of one level as one mesh (three's `mergeGeometries`), or undefined when they
 * cannot merge: different vertex streams, or indexed and non-indexed meshes mixed.
 */
export function mergeMeshes(device: GraphicsDevice, meshes: readonly Mesh[]): Mesh | undefined {
  const first = meshes[0];
  if (first === undefined) return undefined;
  const layout = layoutOf(first);
  const indexed = isIndexed(first);
  for (const mesh of meshes) {
    if (layoutOf(mesh) !== layout || isIndexed(mesh) !== indexed) return undefined;
  }
  const merged = new Mesh(device);
  for (const element of first.vertexBuffer.getFormat().elements) {
    const parts = meshes.map((mesh) => floatStream(mesh, element.name));
    const length = parts.reduce((sum, part) => sum + (part?.data.length ?? 0), 0);
    const data = new Float32Array(length);
    let at = 0;
    for (const part of parts) {
      if (part === undefined) continue;
      data.set(part.data, at);
      at += part.data.length;
    }
    merged.setVertexStream(element.name, data, element.numComponents);
  }
  if (indexed) {
    const indices: number[] = [];
    let offset = 0;
    for (const mesh of meshes) {
      const own: number[] = [];
      mesh.getIndices(own);
      for (const index of own) indices.push(index + offset);
      offset += mesh.vertexBuffer.getNumVertices();
    }
    merged.setIndices(Uint32Array.from(indices));
  }
  merged.update();
  return merged;
}

/** Drops the reference a level part held and frees it when nothing else draws it. */
function release(mesh: Mesh): void {
  mesh.decRefCount();
  if (mesh.refCount < 1) mesh.destroy();
}

export function meshOf(device: GraphicsDevice, model: LoadedModel): SlotMesh | undefined {
  const levels: Mesh[] = [];
  let material: Material | undefined;
  for (const level of loadedModelLevels(device, model)) {
    const first = level.parts[0];
    if (first === undefined) continue;
    material ??= first.material;
    const meshes = level.parts.map((part) => part.mesh);
    // Meshes with different streams cannot merge: the first mesh then stands for the level.
    const merged = meshes.length === 1 ? undefined : mergeMeshes(device, meshes);
    if (merged === undefined) {
      levels.push(first.mesh);
      for (const mesh of meshes.slice(1)) release(mesh);
    } else {
      merged.incRefCount();
      levels.push(merged);
      for (const mesh of meshes) release(mesh);
    }
  }
  if (material === undefined || levels.length === 0) {
    for (const mesh of levels) release(mesh);
    return undefined;
  }
  return { levels, material };
}

/**
 * The baked levels of each loaded model, made once and kept as long as the model: models load
 * once per application and stay for the visit, as the meshes three baked from them did.
 */
const baked = new WeakMap<LoadedModel, SlotMesh | null>();

export function useSlotMesh(id: ModelSlotId): SlotMesh | undefined {
  const { app } = useEngine();
  const model = useSlotModel(id);
  return model === undefined ? undefined : bakedSlotMesh(app.graphicsDevice, model);
}

/** The baked levels of a loaded model (`meshOf`), made once per model. */
export function bakedSlotMesh(device: GraphicsDevice, model: LoadedModel): SlotMesh | undefined {
  let entry = baked.get(model);
  if (entry === undefined) {
    entry = meshOf(device, model) ?? null;
    baked.set(model, entry);
  }
  return entry ?? undefined;
}
