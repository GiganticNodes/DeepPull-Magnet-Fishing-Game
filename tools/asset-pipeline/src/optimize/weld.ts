import { Primitive, type Accessor, type Document, type TypedArray } from '@gltf-transform/core';

type TypedArrayConstructor = new (length: number) => TypedArray;

/** A copy of the accessor holding only the listed elements, in that order. */
export function gatherElements(
  accessor: Accessor,
  order: ArrayLike<number>,
  count: number,
): Accessor {
  const source = accessor.getArray();
  if (source === null) throw new TypeError(`Accessor ${accessor.getName()} has no data.`);
  const size = accessor.getElementSize();
  const target = new (source.constructor as TypedArrayConstructor)(count * size);
  for (let i = 0; i < count; i += 1) {
    const from = (order[i] ?? 0) * size;
    for (let k = 0; k < size; k += 1) target[i * size + k] = source[from + k] ?? 0;
  }
  return accessor.clone().setArray(target);
}

/** The smallest index array type for a vertex count, avoiding the WebGL2 restart index. */
export function indexArrayFor(
  vertexCount: number,
  length: number,
): Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer> {
  return vertexCount < 65535 ? new Uint16Array(length) : new Uint32Array(length);
}

/**
 * Merges vertices whose attributes are bitwise identical in every attribute and rewrites the
 * indices. Primitives with morph targets are left alone. Returns how many vertices were removed.
 */
export function weldPrimitive(document: Document, primitive: Primitive): number {
  if (primitive.listTargets().length > 0) return 0;
  const semantics = primitive.listSemantics();
  const attributes = semantics.map((semantic) => primitive.getAttribute(semantic));
  const first = attributes[0];
  if (first === undefined || first === null || attributes.some((attribute) => attribute === null))
    return 0;
  const vertexCount = first.getCount();

  const views = (attributes as Accessor[]).map((attribute) => {
    const array = attribute.getArray();
    if (array === null) throw new TypeError(`Accessor ${attribute.getName()} has no data.`);
    return {
      bytes: Buffer.from(array.buffer, array.byteOffset, array.byteLength),
      size: attribute.getElementSize() * attribute.getComponentSize(),
    };
  });

  const remap = new Uint32Array(vertexCount);
  const kept: number[] = [];
  const seen = new Map<string, number>();
  for (let i = 0; i < vertexCount; i += 1) {
    let key = '';
    for (const view of views)
      key += view.bytes.toString('latin1', i * view.size, (i + 1) * view.size);
    const existing = seen.get(key);
    if (existing === undefined) {
      seen.set(key, kept.length);
      remap[i] = kept.length;
      kept.push(i);
    } else {
      remap[i] = existing;
    }
  }

  const sourceIndices = primitive.getIndices()?.getArray() ?? null;
  const indexCount = sourceIndices === null ? vertexCount : sourceIndices.length;
  if (kept.length === vertexCount && sourceIndices !== null) return 0;

  const indices = indexArrayFor(kept.length, indexCount);
  for (let i = 0; i < indexCount; i += 1) {
    indices[i] = remap[sourceIndices === null ? i : (sourceIndices[i] ?? 0)] ?? 0;
  }
  for (const [index, semantic] of semantics.entries()) {
    const attribute = attributes[index];
    if (attribute === null || attribute === undefined) continue;
    primitive.setAttribute(semantic, gatherElements(attribute, kept, kept.length));
  }
  const previous = primitive.getIndices();
  const indexAccessor = (previous === null ? document.createAccessor() : previous.clone())
    .setType('SCALAR')
    .setArray(indices);
  if (previous === null) indexAccessor.setBuffer(first.getBuffer());
  primitive.setIndices(indexAccessor);
  return vertexCount - kept.length;
}

/** Welds every indexed or unindexed triangle primitive of the document. */
export function weldAll(document: Document): number {
  let removed = 0;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      if (primitive.getMode() !== Primitive.Mode.TRIANGLES) continue;
      removed += weldPrimitive(document, primitive);
    }
  }
  return removed;
}
