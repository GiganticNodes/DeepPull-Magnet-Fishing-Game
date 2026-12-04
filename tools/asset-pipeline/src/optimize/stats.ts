import { Primitive, type Document, type Mesh, type Node, type vec3 } from '@gltf-transform/core';

/** Triangles a primitive draws. */
export function triangleCount(primitive: Primitive): number {
  const indices = primitive.getIndices();
  const position = primitive.getAttribute('POSITION');
  const count = indices?.getCount() ?? position?.getCount() ?? 0;
  switch (primitive.getMode()) {
    case Primitive.Mode.TRIANGLES:
      return Math.floor(count / 3);
    case Primitive.Mode.TRIANGLE_STRIP:
    case Primitive.Mode.TRIANGLE_FAN:
      return Math.max(0, count - 2);
    default:
      return 0;
  }
}

/**
 * The level of detail a mesh node belongs to: the style guide names the LOD meshes
 * `<slot>_LOD0`, `<slot>_LOD1`, `<slot>_LOD2`. A node without such a name takes the level of its
 * nearest named ancestor, else `other`.
 */
export function lodOf(node: Node): string {
  let current: Node | null = node;
  while (current !== null) {
    const match = /_LOD(\d+)$/.exec(current.getName());
    if (match?.[1] !== undefined) return `LOD${match[1]}`;
    current = current.getParentNode();
  }
  return 'other';
}

export interface GeometryStats {
  /** Triangles drawn by all mesh nodes. */
  readonly triangles: number;
  /** Triangles per level of detail, for example `{ LOD0: 3854, LOD1: 1132 }`. */
  readonly lods: Readonly<Record<string, number>>;
  /** Vertices stored, over every distinct primitive. */
  readonly vertices: number;
  readonly meshes: number;
  readonly primitives: number;
  /** Names of the nodes that carry a mesh, sorted. */
  readonly meshNodes: readonly string[];
  readonly animations: readonly string[];
  readonly skins: number;
}

export function geometryStats(document: Document): GeometryStats {
  const root = document.getRoot();
  const lods: Record<string, number> = {};
  let triangles = 0;
  const meshNodes: string[] = [];
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (mesh === null) continue;
    meshNodes.push(node.getName());
    const count = mesh
      .listPrimitives()
      .reduce((sum, primitive) => sum + triangleCount(primitive), 0);
    triangles += count;
    const lod = lodOf(node);
    lods[lod] = (lods[lod] ?? 0) + count;
  }
  const primitives = root.listMeshes().flatMap((mesh) => mesh.listPrimitives());
  const vertices = primitives.reduce(
    (sum, primitive) => sum + (primitive.getAttribute('POSITION')?.getCount() ?? 0),
    0,
  );
  const sortedLods = Object.fromEntries(
    Object.entries(lods).sort(([a], [b]) => a.localeCompare(b)),
  );
  return {
    triangles,
    lods: sortedLods,
    vertices,
    meshes: root.listMeshes().length,
    primitives: primitives.length,
    meshNodes: meshNodes.sort(),
    animations: root.listAnimations().map((animation) => animation.getName()),
    skins: root.listSkins().length,
  };
}

export interface Bounds {
  readonly min: vec3;
  readonly max: vec3;
}

/** Grows bounds kept as [minX, minY, minZ, maxX, maxY, maxZ] by a point. */
export function extendBounds(box: number[], point: readonly number[]): void {
  for (let axis = 0; axis < 3; axis += 1) {
    const value = point[axis] ?? 0;
    if (value < (box[axis] ?? Infinity)) box[axis] = value;
    if (value > (box[axis + 3] ?? -Infinity)) box[axis + 3] = value;
  }
}

export function emptyBounds(): number[] {
  return [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
}

/** Bounds from the flat [min, max] form, or undefined when nothing extended them. */
export function toBounds(box: readonly number[]): Bounds | undefined {
  const [minX = 0, minY = 0, minZ = 0, maxX = 0, maxY = 0, maxZ = 0] = box;
  if (minX > maxX) return undefined;
  const min: vec3 = [minX, minY, minZ];
  const max: vec3 = [maxX, maxY, maxZ];
  return { min, max };
}

/** Bounds of a mesh's decoded POSITION values in its own space, or undefined without positions. */
export function meshPositionBounds(mesh: Mesh): Bounds | undefined {
  const box = emptyBounds();
  const element = [0, 0, 0];
  for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute('POSITION');
    if (position === null) continue;
    for (let i = 0; i < position.getCount(); i += 1) {
      position.getElement(i, element);
      extendBounds(box, element);
    }
  }
  return toBounds(box);
}
