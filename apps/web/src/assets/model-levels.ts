import {
  Box3,
  BufferAttribute,
  Mesh,
  SkinnedMesh,
  Sphere,
  Vector3,
  type BufferGeometry,
  type InterleavedBufferAttribute,
  type Material,
  type Matrix4,
  type Object3D,
} from 'three';

/**
 * The levels of detail of a model from the asset pipeline (ADR 0008). Every GLB holds all its
 * levels as mesh nodes `<slot>_LOD0`, `<slot>_LOD1`, `<slot>_LOD2` at the same place, so a scene
 * must draw one level per object, chosen by its distance from the camera. Positions, normals,
 * and tangents are quantized (normalized integers with the dequantization in the node matrix):
 * a geometry that bakes a matrix into its vertices takes float copies first, or the values
 * would clamp to [-1, 1].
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

/** The level an object belongs to: its own `_LOD<n>` name or that of its nearest named ancestor. */
export function levelOf(object: Object3D): number | undefined {
  for (let current: Object3D | null = object; current !== null; current = current.parent) {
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

/** A float copy of an attribute: quantized values are decoded, interleaved ones unpacked. */
export function floatAttribute(
  attribute: BufferAttribute | InterleavedBufferAttribute,
): BufferAttribute {
  const { count, itemSize } = attribute;
  const array = new Float32Array(count * itemSize);
  for (let index = 0; index < count; index += 1) {
    const offset = index * itemSize;
    array[offset] = attribute.getX(index);
    if (itemSize > 1) array[offset + 1] = attribute.getY(index);
    if (itemSize > 2) array[offset + 2] = attribute.getZ(index);
    if (itemSize > 3) array[offset + 3] = attribute.getW(index);
  }
  return new BufferAttribute(array, itemSize, false);
}

/** Attributes a matrix changes; every other attribute is kept as it is. */
const TRANSFORMED_ATTRIBUTES = ['position', 'normal', 'tangent'] as const;

/**
 * A copy of a geometry with `matrix` baked into it: positions, normals, and tangents as floats
 * first, so quantized values never clamp. The source is left untouched.
 */
export function bakedGeometry(source: BufferGeometry, matrix: Matrix4): BufferGeometry {
  const geometry = source.clone();
  for (const name of TRANSFORMED_ATTRIBUTES) {
    const attribute = source.getAttribute(name) as
      BufferAttribute | InterleavedBufferAttribute | undefined;
    if (attribute !== undefined) geometry.setAttribute(name, floatAttribute(attribute));
  }
  geometry.applyMatrix4(matrix);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** One level of a model: its meshes baked into the model's frame. */
export interface ModelLevel {
  readonly level: number;
  /** One geometry per mesh of the level, each with the material it is drawn with. */
  readonly parts: readonly { readonly geometry: BufferGeometry; readonly material: Material }[];
}

/**
 * The levels of a loaded model, finest first, each mesh baked into the frame of `root`. A
 * model without `_LOD<n>` names is one level. Skinned meshes are skipped: they cannot be baked.
 */
export function modelLevels(root: Object3D): readonly ModelLevel[] {
  root.updateMatrixWorld(true);
  const inverse = root.matrixWorld.clone().invert();
  const byLevel = new Map<number, { geometry: BufferGeometry; material: Material }[]>();
  root.traverse((object) => {
    if (!(object instanceof Mesh) || object instanceof SkinnedMesh) return;
    const own = object.material as Material | Material[];
    const material: Material | undefined = Array.isArray(own) ? own[0] : own;
    if (material === undefined) return;
    const level = levelOf(object) ?? 0;
    const matrix = inverse.clone().multiply(object.matrixWorld);
    const parts = byLevel.get(level) ?? [];
    parts.push({ geometry: bakedGeometry(object.geometry as BufferGeometry, matrix), material });
    byLevel.set(level, parts);
  });
  return [...byLevel.entries()]
    .sort(([a], [b]) => a - b)
    .map(([level, parts]) => ({ level, parts }));
}

/** The bounding sphere of the finest level of a model, in the frame of its root. */
export function finestBounds(root: Object3D): Sphere {
  root.updateMatrixWorld(true);
  const box = new Box3();
  const inverse = root.matrixWorld.clone().invert();
  const finest = new Map<number, Box3>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const geometry = object.geometry as BufferGeometry;
    if (geometry.boundingBox === null) geometry.computeBoundingBox();
    const local = geometry.boundingBox;
    if (local === null) return;
    const level = levelOf(object) ?? 0;
    const placed = local.clone().applyMatrix4(inverse.clone().multiply(object.matrixWorld));
    const known = finest.get(level);
    finest.set(level, known === undefined ? placed : known.union(placed));
  });
  const first = [...finest.entries()].sort(([a], [b]) => a - b)[0];
  if (first !== undefined) box.copy(first[1]);
  return box.isEmpty() ? new Sphere(new Vector3(), 0) : box.getBoundingSphere(new Sphere());
}

/**
 * Shows one level of a mounted model at a time. Collects the objects named `_LOD<n>` under a
 * root once, then switches their visibility; nothing is allocated per update.
 */
export class LevelSwitch {
  private readonly levels: readonly (readonly Object3D[])[];
  private shown = -1;

  constructor(root: Object3D) {
    const byLevel = new Map<number, Object3D[]>();
    root.traverse((object) => {
      const match = LOD_NAME.exec(object.name);
      if (match?.[1] === undefined) return;
      // Only the outermost named object of a branch switches; its children follow it.
      if (object.parent !== null && levelOf(object.parent) !== undefined) return;
      const level = Number(match[1]);
      const list = byLevel.get(level) ?? [];
      list.push(object);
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
    if (level === this.shown) return;
    this.shown = level;
    for (const [index, objects] of this.levels.entries()) {
      for (const object of objects) object.visible = index === level;
    }
  }
}
