import { createHash } from 'node:crypto';

import {
  Root,
  type Accessor,
  type Document,
  type Property,
  type TypedArray,
} from '@gltf-transform/core';

function bytesOf(array: TypedArray | Uint8Array): Uint8Array {
  return new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
}

function digest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Points every reference to `duplicate` at `kept`, then disposes the duplicate. */
function replace(duplicate: Property, kept: Property): void {
  for (const parent of duplicate.listParents()) {
    if (!(parent instanceof Root)) parent.swap(duplicate, kept);
  }
  duplicate.dispose();
}

function accessorKey(accessor: Accessor): string | undefined {
  const array = accessor.getArray();
  if (array === null || accessor.getSparse()) return undefined;
  return [
    accessor.getType(),
    accessor.getComponentType(),
    accessor.getNormalized(),
    accessor.getCount(),
    accessor.getBuffer()?.getName() ?? '',
    digest(bytesOf(array)),
  ].join(':');
}

/**
 * Merges byte identical accessors and textures, and deeply equal materials, so each is stored
 * once. Returns how many properties were merged.
 */
export function dedupProperties(document: Document): number {
  const root = document.getRoot();
  let merged = 0;

  const accessors = new Map<string, Accessor>();
  for (const accessor of root.listAccessors()) {
    const key = accessorKey(accessor);
    if (key === undefined) continue;
    const kept = accessors.get(key);
    if (kept === undefined) accessors.set(key, accessor);
    else {
      replace(accessor, kept);
      merged += 1;
    }
  }

  const textures = new Map<string, Property>();
  for (const texture of root.listTextures()) {
    const image = texture.getImage();
    if (image === null) continue;
    const key = `${texture.getMimeType()}:${digest(image)}`;
    const kept = textures.get(key);
    if (kept === undefined) textures.set(key, texture);
    else {
      replace(texture, kept);
      merged += 1;
    }
  }

  const materials = root.listMaterials();
  const disposed = new Set<Property>();
  for (let i = 0; i < materials.length; i += 1) {
    const kept = materials[i];
    if (kept === undefined || disposed.has(kept)) continue;
    for (let j = i + 1; j < materials.length; j += 1) {
      const candidate = materials[j];
      if (candidate === undefined || disposed.has(candidate)) continue;
      if (kept.equals(candidate)) {
        replace(candidate, kept);
        disposed.add(candidate);
        merged += 1;
      }
    }
  }
  return merged;
}
