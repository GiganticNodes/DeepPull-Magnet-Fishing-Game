import { Animation, Root, type Document, type Property } from '@gltf-transform/core';

function onlyRoot(property: Property): boolean {
  return property.listParents().every((parent) => parent instanceof Root);
}

/**
 * Disposes every property that nothing but the root refers to: nodes outside the scene graph,
 * unused skins, meshes, materials, textures, accessors, and animation samplers, and animations
 * without channels. Repeats until stable, since disposing a mesh can free its accessors. Empty
 * leaf nodes inside the scene are kept: they can be attachment points for the game. Vertex
 * attributes are never removed (the vertex colors carry the baked occlusion).
 */
export function pruneUnused(document: Document): number {
  const root = document.getRoot();
  let removed = 0;
  let changed = true;
  while (changed) {
    changed = false;
    const lists: Property[][] = [
      root.listNodes(),
      root.listSkins(),
      root.listMeshes(),
      root.listMaterials(),
      root.listTextures(),
      root.listAccessors(),
    ];
    for (const list of lists) {
      for (const property of list) {
        if (onlyRoot(property)) {
          property.dispose();
          removed += 1;
          changed = true;
        }
      }
    }
    for (const animation of root.listAnimations()) {
      for (const sampler of animation.listSamplers()) {
        const used = sampler
          .listParents()
          .some((parent) => !(parent instanceof Animation) && !(parent instanceof Root));
        if (!used) {
          sampler.dispose();
          removed += 1;
          changed = true;
        }
      }
      if (animation.listChannels().length === 0) {
        animation.dispose();
        removed += 1;
        changed = true;
      }
    }
  }
  return removed;
}
