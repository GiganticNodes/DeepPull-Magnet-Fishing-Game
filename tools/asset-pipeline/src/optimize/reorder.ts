import { Primitive, type Document } from '@gltf-transform/core';
import type { MeshoptEncoder } from 'meshoptimizer';

import { gatherElements, indexArrayFor } from './weld.ts';

/**
 * Reorders the triangles of each indexed triangle primitive for the vertex cache and the
 * vertices for fetch locality with meshoptimizer, tuned for compressed size (as glTF Transform
 * does before Meshopt compression). Vertices that no triangle uses are dropped.
 */
export function reorderAll(document: Document, encoder: typeof MeshoptEncoder): void {
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      if (primitive.getMode() !== Primitive.Mode.TRIANGLES || primitive.listTargets().length > 0)
        continue;
      const indexAccessor = primitive.getIndices();
      const source = indexAccessor?.getArray() ?? null;
      if (indexAccessor === null || source === null || source.length === 0) continue;

      const indices = Uint32Array.from(source);
      const [remap, unique] = encoder.reorderMesh(indices, true, true);
      // order[newIndex] = oldIndex, from remap[oldIndex] = newIndex.
      const order = new Uint32Array(unique);
      for (let oldIndex = 0; oldIndex < remap.length; oldIndex += 1) {
        const newIndex = remap[oldIndex] ?? 0xffffffff;
        if (newIndex !== 0xffffffff) order[newIndex] = oldIndex;
      }
      for (const semantic of primitive.listSemantics()) {
        const attribute = primitive.getAttribute(semantic);
        if (attribute !== null)
          primitive.setAttribute(semantic, gatherElements(attribute, order, unique));
      }
      const packed = indexArrayFor(unique, indices.length);
      packed.set(indices);
      primitive.setIndices(indexAccessor.clone().setArray(packed));
    }
  }
}
