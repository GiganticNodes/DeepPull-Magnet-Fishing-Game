import {
  BoundingBox,
  BoundingSphere,
  Mat4,
  Mesh,
  SEMANTIC_COLOR,
  SEMANTIC_NORMAL,
  SEMANTIC_POSITION,
  SEMANTIC_TANGENT,
  SEMANTIC_TEXCOORD0,
  SEMANTIC_TEXCOORD1,
  TYPE_INT16,
  TYPE_INT8,
  TYPE_UINT16,
  TYPE_UINT8,
  Vec3,
  type Entity,
  type GraphNode,
  type GraphicsDevice,
  type Material,
  type RenderComponent,
} from 'playcanvas';

import type { LoadedModel } from './loaders.ts';

/**
 * The levels of detail of a model from the asset pipeline (ADR 0008), on the PlayCanvas scene
 * graph (ADR 0010). Every GLB holds all its levels as mesh nodes `<slot>_LOD0`, `<slot>_LOD1`,
 * `<slot>_LOD2` at the same place, so a scene must draw one level per object, chosen by its
 * distance from the camera. Positions, normals, and tangents are quantized (normalized integers
 * with the dequantization in the node transform). PlayCanvas keeps them quantized on the GPU and
 * `Mesh.getPositions` returns the raw integers, so a mesh that bakes a transform into its
 * vertices reads them through `floatStream`, which decodes them first.
 */

const LOD_NAME = /_LOD(\d+)$/;

/** The size a model must have to switch levels at the distances of the quality preset. */
const REFERENCE_RADIUS_METERS = 4;
/** Smaller models switch sooner, larger ones a little later, within these factors. */
const MIN_SIZE_FACTOR = 0.25;
const MAX_SIZE_FACTOR = 1.25;
/**
 * The factors of props repeated by the dozen (the instanced placements of a location): their
 * switch distances follow their size down to a twentieth of the preset's (a pebble of 0.3 m
 * leaves its finest level at a few meters, not 12.5), and up to 0.6 of it, so trees take their
 * coarser level past 30 m on medium instead of staying at their finest across a whole lake
 * area. Measured at the five fishing spots with the region scatter around them, this keeps the
 * medium frame under the PRD 19 budget (Task 4 notes in the open world plan).
 */
const MIN_INSTANCED_FACTOR = 0.05;
const MAX_INSTANCED_FACTOR = 0.6;
/** A level stays shown until the distance passes its bound by this share, so it never flickers. */
const HYSTERESIS = 0.08;

/** A node of a scene graph, as far as the level names go. */
export interface NamedNode {
  readonly name: string;
  readonly parent: NamedNode | null;
}

/** The level a node belongs to: its own `_LOD<n>` name or that of its nearest named ancestor. */
export function levelOf(node: NamedNode): number | undefined {
  for (let current: NamedNode | null = node; current !== null; current = current.parent) {
    const match = LOD_NAME.exec(current.name);
    if (match?.[1] !== undefined) return Number(match[1]);
  }
  return undefined;
}

/**
 * The level to draw at `distance` from the camera. `switches[n]` is where level `n + 1` takes
 * over from level `n`. The level shown now (`current`) is kept a little past its bounds.
 */
export function levelForDistance(
  distance: number,
  switches: readonly number[],
  levels: number,
  current?: number,
): number {
  let level = 0;
  for (const [index, at] of switches.entries()) {
    if (index >= levels - 1) break;
    // Leaving the current level takes a little more distance in either direction.
    const bound =
      current === undefined ? at : current <= index ? at * (1 + HYSTERESIS) : at * (1 - HYSTERESIS);
    if (distance > bound) level = index + 1;
  }
  return level;
}

/** How a model of a bounding radius scales the distances of the quality preset. */
export function sizeFactor(radius: number): number {
  return Math.min(MAX_SIZE_FACTOR, Math.max(MIN_SIZE_FACTOR, radius / REFERENCE_RADIUS_METERS));
}

/** The distances at which a model of a bounding radius switches to its second and third level. */
export function levelSwitches(
  radius: number,
  lodDistances: readonly [number, number],
): readonly [number, number] {
  const factor = sizeFactor(radius);
  return [lodDistances[0] * factor, lodDistances[1] * factor];
}

/** How a repeated, instanced prop of a bounding radius scales the distances of the preset. */
export function instancedSizeFactor(radius: number): number {
  return Math.min(
    MAX_INSTANCED_FACTOR,
    Math.max(MIN_INSTANCED_FACTOR, radius / REFERENCE_RADIUS_METERS),
  );
}

/** The distances at which a repeated, instanced prop switches to its second and third level. */
export function instancedLevelSwitches(
  radius: number,
  lodDistances: readonly [number, number],
): readonly [number, number] {
  const factor = instancedSizeFactor(radius);
  return [lodDistances[0] * factor, lodDistances[1] * factor];
}

/**
 * Beyond this distance a small repeated prop (smaller than the reference size) is not drawn at
 * all, twice its second switch: tufts, reeds, pebbles, and lily pads vanish into the grass long
 * before the fog (on medium a pebble of 0.3 m at 22.5 m, a tuft of 0.33 m at about 25 m).
 */
export function instancedCullDistance(
  radius: number,
  lodDistances: readonly [number, number],
): number {
  return radius < REFERENCE_RADIUS_METERS
    ? lodDistances[1] * instancedSizeFactor(radius) * 2
    : Infinity;
}

/** Decodes one stored value of a vertex element, as the GPU reads it. */
export function dequantize(value: number, dataType: number, normalize: boolean): number {
  if (!normalize) return value;
  switch (dataType) {
    case TYPE_INT8:
      return Math.max(value / 127, -1);
    case TYPE_UINT8:
      return value / 255;
    case TYPE_INT16:
      return Math.max(value / 32767, -1);
    case TYPE_UINT16:
      return value / 65535;
    default:
      return value;
  }
}

/** A vertex stream as floats: the values and how many make one vertex. */
export interface FloatStream {
  readonly data: Float32Array;
  readonly components: number;
}

/**
 * A vertex stream of a mesh as floats, decoded the way the GPU decodes it (normalized integers
 * divided out), or undefined when the mesh has no such stream.
 */
export function floatStream(mesh: Mesh, semantic: string): FloatStream | undefined {
  const element = mesh.vertexBuffer.getFormat().elements.find((entry) => entry.name === semantic);
  if (element === undefined) return undefined;
  const raw: number[] = [];
  const count = mesh.getVertexStream(semantic, raw);
  const components = element.numComponents;
  const data = new Float32Array(count * components);
  for (let index = 0; index < data.length; index += 1) {
    data[index] = dequantize(raw[index] ?? 0, element.dataType, element.normalize);
  }
  return { data, components };
}

const POINT = new Vec3();
const NORMAL_MATRIX = new Mat4();

/**
 * A copy of a mesh with `matrix` baked into it, all in floats: positions moved, normals and
 * tangents turned (tangent handedness kept), UVs and vertex colors copied, indices kept. The
 * source is left untouched. Skinning data is not copied: skinned meshes are never baked.
 */
export function bakedMesh(device: GraphicsDevice, source: Mesh, matrix: Mat4): Mesh {
  const mesh = new Mesh(device);
  const positions = floatStream(source, SEMANTIC_POSITION);
  if (positions !== undefined) {
    const { data, components } = positions;
    const baked = new Float32Array((data.length / components) * 3);
    for (let vertex = 0; vertex * components < data.length; vertex += 1) {
      const at = vertex * components;
      POINT.set(data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0);
      matrix.transformPoint(POINT, POINT);
      baked[vertex * 3] = POINT.x;
      baked[vertex * 3 + 1] = POINT.y;
      baked[vertex * 3 + 2] = POINT.z;
    }
    mesh.setPositions(baked);
  }
  // Directions turn with the inverse transpose, so non uniform scales keep normals upright.
  NORMAL_MATRIX.copy(matrix).invert().transpose();
  for (const semantic of [SEMANTIC_NORMAL, SEMANTIC_TANGENT] as const) {
    const stream = floatStream(source, semantic);
    if (stream === undefined) continue;
    const { data, components } = stream;
    const baked = new Float32Array(data.length);
    const turn = semantic === SEMANTIC_NORMAL ? NORMAL_MATRIX : matrix;
    for (let at = 0; at < data.length; at += components) {
      POINT.set(data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0);
      turn.transformVector(POINT, POINT).normalize();
      baked[at] = POINT.x;
      baked[at + 1] = POINT.y;
      baked[at + 2] = POINT.z;
      if (components > 3) baked[at + 3] = data[at + 3] ?? 1;
    }
    mesh.setVertexStream(semantic, baked, components);
  }
  for (const semantic of [SEMANTIC_TEXCOORD0, SEMANTIC_TEXCOORD1, SEMANTIC_COLOR] as const) {
    const stream = floatStream(source, semantic);
    if (stream !== undefined) mesh.setVertexStream(semantic, stream.data, stream.components);
  }
  const indices: number[] = [];
  const indexCount = source.getIndices(indices);
  if (indexCount > 0) mesh.setIndices(Uint32Array.from(indices));
  mesh.update();
  return mesh;
}

/** One level of a model: its meshes baked into the model's frame, each with its material. */
export interface ModelLevel {
  readonly level: number;
  readonly parts: readonly { readonly mesh: Mesh; readonly material: Material }[];
}

/** The render components of an entity and of every entity under it. */
function renderComponents(root: Entity): readonly RenderComponent[] {
  return root.findComponents('render');
}

/**
 * The levels of a model instance, finest first, each mesh baked into the frame of `root`. A
 * model without `_LOD<n>` names is one level. Skinned meshes are skipped: they cannot be baked.
 * The meshes are new and owned by the caller; each holds a reference of its own (see
 * `SharedMesh`), so mesh instances that draw it never destroy it.
 */
export function modelLevels(device: GraphicsDevice, root: Entity): readonly ModelLevel[] {
  const inverse = new Mat4().copy(root.getWorldTransform()).invert();
  const byLevel = new Map<number, { mesh: Mesh; material: Material }[]>();
  for (const render of renderComponents(root)) {
    const node = render.entity;
    const relative = new Mat4().mul2(inverse, node.getWorldTransform());
    for (const instance of render.meshInstances) {
      const { mesh: source, material } = instance;
      if (instance.skinInstance !== null || source === null || material === null) continue;
      const level = levelOf(node) ?? 0;
      const mesh = bakedMesh(device, source, relative);
      mesh.incRefCount();
      const parts = byLevel.get(level) ?? [];
      parts.push({ mesh, material });
      byLevel.set(level, parts);
    }
  }
  return [...byLevel.entries()]
    .sort(([a], [b]) => a - b)
    .map(([level, parts]) => ({ level, parts }));
}

/**
 * The levels of a loaded model: an instance is made, baked, and destroyed again. This is the
 * input of instancing (open world plan ruling 6): one geometry per level per repeated prop.
 */
export function loadedModelLevels(
  device: GraphicsDevice,
  model: LoadedModel,
): readonly ModelLevel[] {
  const instance = model.instantiateRenderEntity();
  try {
    return modelLevels(device, instance);
  } finally {
    instance.destroy();
  }
}

/** The bounding sphere of the finest level of a model, in the frame of its root. */
export function finestBounds(root: Entity): BoundingSphere {
  const box = finestBox(root);
  return new BoundingSphere(box.center.clone(), box.halfExtents.length());
}

/** The bounding box of the finest level of a model, in the frame of its root. */
export function finestBox(root: Entity): BoundingBox {
  const inverse = new Mat4().copy(root.getWorldTransform()).invert();
  const finest = new Map<number, BoundingBox>();
  const placed = new BoundingBox();
  const relative = new Mat4();
  for (const render of renderComponents(root)) {
    const node = render.entity;
    relative.mul2(inverse, node.getWorldTransform());
    const level = levelOf(node) ?? 0;
    for (const instance of render.meshInstances) {
      if (instance.mesh === null) continue;
      placed.setFromTransformedAabb(instance.mesh.aabb, relative);
      const known = finest.get(level);
      if (known === undefined) finest.set(level, placed.clone());
      else known.add(placed);
    }
  }
  const first = [...finest.entries()].sort(([a], [b]) => a - b)[0];
  return first === undefined ? new BoundingBox(new Vec3(), new Vec3()) : first[1];
}

/** A node whose drawing can be switched off with everything under it. */
interface SwitchableNode extends NamedNode {
  enabled: boolean;
}

/**
 * Shows one level of a mounted model at a time. Collects the nodes named `_LOD<n>` under a root
 * once, then switches them on and off (`enabled`, which takes their children along); nothing is
 * allocated per update.
 */
export class LevelSwitch {
  private readonly levels: readonly (readonly SwitchableNode[])[];
  private shown = -1;

  constructor(root: GraphNode) {
    const byLevel = new Map<number, SwitchableNode[]>();
    root.forEach((node) => {
      const match = LOD_NAME.exec(node.name);
      if (match?.[1] === undefined) return;
      // Only the outermost named node of a branch switches; its children follow it.
      if (node.parent !== null && levelOf(node.parent) !== undefined) return;
      const level = Number(match[1]);
      const list = byLevel.get(level) ?? [];
      list.push(node);
      byLevel.set(level, list);
    });
    this.levels = [...byLevel.entries()].sort(([a], [b]) => a - b).map(([, list]) => list);
  }

  /** How many levels the model has; 0 for a model without level names. */
  get count(): number {
    return this.levels.length;
  }

  /** The level shown now, or -1 before the first update. */
  get current(): number {
    return this.shown;
  }

  /** Shows the level for `distance`, or nothing when `visible` is false. */
  update(distance: number, switches: readonly number[], visible = true): void {
    if (this.levels.length === 0) return;
    const level = visible
      ? levelForDistance(
          distance,
          switches,
          this.levels.length,
          this.shown < 0 ? undefined : this.shown,
        )
      : -1;
    this.show(level);
  }

  /** Shows one level by its index (finest first), or nothing for -1. */
  show(level: number): void {
    if (level === this.shown) return;
    this.shown = level;
    for (const [index, nodes] of this.levels.entries()) {
      for (const node of nodes) node.enabled = index === level;
    }
  }
}
