import {
  BLEND_NONE,
  CULLFACE_BACK,
  CULLFACE_FRONT,
  CULLFACE_NONE,
  MeshInstance,
  type Entity,
  type Material,
  type Vec3,
} from 'playcanvas';

/**
 * Drawing of blended materials: a solid pass first, then three's two pass blend (ADR 0010).
 *
 * The pipeline's models carry one hero material, and where a model has glass its alpha is baked
 * into the albedo and the whole material is `alphaMode: BLEND`. Both engines draw a blended
 * material without depth writes, so inside one mesh a seat or a wheel well drawn after the roof
 * covers it: a vehicle looked like an open cage. `splitBlendPasses` first draws every texel that
 * is solid (alpha at least `SOLID_ALPHA`) as an opaque cutout with depth writes, and then the
 * blended passes over it, which only add the glass: the solid texels redraw themselves.
 *
 * A glTF material with `alphaMode: BLEND` and `doubleSided` is drawn blended without depth
 * writes by both engines. three draws such a mesh twice, its back faces first and its front
 * faces over them (`Material.forceSinglePass` off), so the far side of a wheel rim or the inside
 * of a cab never covers the near side. PlayCanvas draws both sides in one pass in the order of
 * the triangles, and a vehicle model showed its wheels inside out and its cab through the doors.
 * `splitBlendPasses` gives every such mesh instance a back face pass and a front face pass,
 * sorted so the back faces of an object draw just before its front faces.
 */

/** Texels at least this opaque are drawn in the solid pass; the glass stays for the blend. */
export const SOLID_ALPHA = 0.95;

/** How much farther the back face pass sorts than the front face pass of the same mesh, in meters. */
export const BACK_PASS_SORT_OFFSET = 1e-3;

interface PassMaterials {
  readonly solid: Material;
  readonly back: Material;
  readonly front: Material;
}

/** One back and one front material per source material, shared by every placement. */
const passesByMaterial = new WeakMap<Material, PassMaterials>();

/** True for a blended material: it gets a solid pass before its blend. */
export function isBlended(material: Material | null): boolean {
  return material !== null && material.blendType !== BLEND_NONE;
}

/** True for a material three would have drawn in two passes. */
export function needsTwoPasses(material: Material | null): boolean {
  return isBlended(material) && material?.cull === CULLFACE_NONE;
}

function passMaterials(material: Material): PassMaterials {
  let passes = passesByMaterial.get(material);
  if (passes === undefined) {
    const solid = material.clone();
    solid.name = `${material.name}#solid`;
    solid.blendType = BLEND_NONE;
    solid.depthWrite = true;
    solid.alphaTest = SOLID_ALPHA;
    solid.update();
    const back = material.clone();
    back.name = `${material.name}#back`;
    back.cull = CULLFACE_FRONT;
    back.update();
    const front = material.clone();
    front.name = `${material.name}#front`;
    front.cull = CULLFACE_BACK;
    front.update();
    passes = { solid, back, front };
    passesByMaterial.set(material, passes);
  }
  return passes;
}

/** The default sort distance of PlayCanvas (the bounds' center along the view), pushed back. */
function backPassDistance(instance: MeshInstance, position: Vec3, forward: Vec3): number {
  const center = instance.aabb.center;
  return (
    (center.x - position.x) * forward.x +
    (center.y - position.y) * forward.y +
    (center.z - position.z) * forward.z +
    BACK_PASS_SORT_OFFSET
  );
}

/**
 * Replaces every blended mesh instance under `root` with a solid cutout instance and its blended
 * passes: a back face and a front face instance for a two sided material, the material itself
 * otherwise. Render components with a skinned or morphed instance are left as they are. Call it
 * once on a fresh `instantiateRenderEntity` result, before it joins the scene.
 */
export function splitBlendPasses(root: Entity): void {
  for (const render of root.findComponents('render')) {
    const instances = render.meshInstances;
    if (!instances.some((instance) => isBlended(instance.material))) continue;
    const animated = instances.some(
      (instance) => instance.skinInstance !== null || instance.morphInstance !== null,
    );
    if (animated) continue;
    const next: MeshInstance[] = [];
    for (const instance of instances) {
      const { mesh, material, node } = instance;
      if (mesh === null || material === null) continue;
      if (!isBlended(material)) {
        next.push(new MeshInstance(mesh, material, node));
        continue;
      }
      const { solid, back, front } = passMaterials(material);
      next.push(new MeshInstance(mesh, solid, node));
      if (!needsTwoPasses(material)) {
        next.push(new MeshInstance(mesh, material, node));
        continue;
      }
      const backPass = new MeshInstance(mesh, back, node);
      backPass.calculateSortDistance = backPassDistance;
      next.push(backPass, new MeshInstance(mesh, front, node));
    }
    // The new instances hold the meshes before the component destroys the old instances; the
    // component gives them its own shadow settings.
    render.meshInstances = next;
  }
}
