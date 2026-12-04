import {
  Mesh,
  SEMANTIC_BLENDINDICES,
  SEMANTIC_BLENDWEIGHT,
  SEMANTIC_POSITION,
  Vec3,
  type Entity,
  type GraphNode,
  type Mat4,
  type MeshInstance,
} from 'playcanvas';

import { floatStream } from '../../assets/model-levels.ts';
import rubberBoots from './rubber-boots-tuck.json' with { type: 'json' };
import { boneKey } from './wearables.ts';

/**
 * The trouser tuck of the rubber boots (C-183): while the boots are worn, the player's trouser
 * legs are pulled into the boot shafts and the sneaker soles lifted onto the boot soles, so
 * that nothing of the player pokes through the boots in any clip. The worn fit of the boots
 * measured the spec on the player in its bind pose and checked it on every frame of the twelve
 * actions (`assets-src/asset for game/cosmetics/rubber-boots/worn-fit.json`, `tuck`, copied to
 * `rubber-boots-tuck.json`). The tuck moves bind pose vertices once; the clips then skin them
 * like any other vertex. Presentation only.
 *
 * The spec is in Blender axes (x right, y back, z up); the player model is in glTF axes, so a
 * point (x, y, z) of the model is (x, -z, y) in the spec.
 */

/** One part of one leg the tuck moves: the vertices whose strongest bone is one of `bones`. */
export interface TuckPart {
  readonly side: string;
  readonly part: string;
  /** Bone names, as in glTF. */
  readonly bones: readonly string[];
  /** Height of the boot rim. */
  readonly rimZ: number;
  /** The ellipse inside the boot by height: `[z, cx, cy, ax, ay]`, rising in z. */
  readonly levels: readonly (readonly [number, number, number, number, number])[];
}

/** The tuck of a pair of boots. Lengths in meters. */
export interface BootTuck {
  /** How far inside the boot's inner ellipse the trousers stay in the shaft. */
  readonly margin: number;
  /** ... and at the ankle, below `ankleTop - blendHeight`. */
  readonly marginAnkle: number;
  /** Where the ankle margin starts to give way to the shaft margin. */
  readonly ankleTop: number;
  /** How far above the rim the trousers are still moved, and the ankle blend's length. */
  readonly blendHeight: number;
  /** Above the rim the ellipse stays the rim's for this height, then widens. */
  readonly rimClear: number;
  /** How much the ellipse widens per meter above `rimZ + rimClear`: the blousing. */
  readonly flare: number;
  /** No vertex of a tucked part stays below this height: the boot sole's top. */
  readonly floor: number;
  readonly parts: readonly TuckPart[];
}

/** A point in the spec's axes. */
export interface SpecPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`The boot tuck has no number ${key}.`);
  }
  return value;
}

function parseLevel(level: unknown): readonly [number, number, number, number, number] {
  if (
    !Array.isArray(level) ||
    level.length !== 5 ||
    level.some((value) => typeof value !== 'number' || !Number.isFinite(value))
  ) {
    throw new TypeError('A boot tuck level is not [z, cx, cy, ax, ay].');
  }
  const [z, cx, cy, ax, ay] = level as number[];
  if (z === undefined || cx === undefined || cy === undefined || ax === undefined) {
    throw new TypeError('A boot tuck level is not [z, cx, cy, ax, ay].');
  }
  if (ay === undefined || ax <= 0 || ay <= 0) {
    throw new TypeError('A boot tuck ellipse has no positive half axes.');
  }
  return [z, cx, cy, ax, ay];
}

function parsePart(raw: unknown): TuckPart {
  if (!isRecord(raw)) throw new TypeError('A boot tuck part is not an object.');
  const { side, part, bones, levels } = raw;
  if (typeof side !== 'string' || typeof part !== 'string') {
    throw new TypeError('A boot tuck part has no side or name.');
  }
  if (!Array.isArray(bones) || bones.length === 0 || bones.some((b) => typeof b !== 'string')) {
    throw new TypeError(`The boot tuck part ${side} ${part} names no bones.`);
  }
  if (!Array.isArray(levels) || levels.length < 2) {
    throw new TypeError(`The boot tuck part ${side} ${part} has fewer than two levels.`);
  }
  const parsed = levels.map(parseLevel);
  for (let index = 1; index < parsed.length; index += 1) {
    if ((parsed[index]?.[0] ?? 0) <= (parsed[index - 1]?.[0] ?? 0)) {
      throw new TypeError(`The levels of the boot tuck part ${side} ${part} do not rise.`);
    }
  }
  return {
    side,
    part,
    bones: bones as string[],
    rimZ: finite(raw, 'rim_z'),
    levels: parsed,
  };
}

/** Reads the `tuck` of a boots worn fit. Throws when its shape is not the documented one. */
export function parseBootTuck(raw: unknown): BootTuck {
  if (!isRecord(raw) || !Array.isArray(raw.boots) || raw.boots.length === 0) {
    throw new TypeError('The boot tuck has no boots.');
  }
  return {
    margin: finite(raw, 'margin'),
    marginAnkle: finite(raw, 'margin_ankle'),
    ankleTop: finite(raw, 'ankle_top'),
    blendHeight: finite(raw, 'blend_height'),
    rimClear: finite(raw, 'rim_clear'),
    flare: finite(raw, 'flare'),
    floor: finite(raw, 'floor'),
    parts: raw.boots.map(parsePart),
  };
}

/** The tuck of each pair of boots, by cosmetic id: the Rubber Boots. */
export const BOOT_TUCKS: ReadonlyMap<number, BootTuck> = new Map([
  [6, parseBootTuck(rubberBoots.tuck)],
]);

/** The ellipse of a part at a height: linear between levels, held past the first and last. */
export function ellipseAt(
  part: TuckPart,
  z: number,
): { readonly cx: number; readonly cy: number; readonly ax: number; readonly ay: number } {
  const { levels } = part;
  const first = levels[0];
  const last = levels.at(-1);
  if (first === undefined || last === undefined) throw new RangeError('A part has no levels.');
  let below = first;
  let above = first;
  if (z >= last[0]) {
    below = last;
    above = last;
  } else if (z > first[0]) {
    for (let index = 1; index < levels.length; index += 1) {
      const level = levels[index];
      if (level !== undefined && level[0] >= z) {
        above = level;
        below = levels[index - 1] ?? level;
        break;
      }
    }
  }
  const span = above[0] - below[0];
  const t = span > 0 ? (z - below[0]) / span : 0;
  const mix = (index: 1 | 2 | 3 | 4): number => below[index] + (above[index] - below[index]) * t;
  return { cx: mix(1), cy: mix(2), ax: mix(3), ay: mix(4) };
}

/**
 * How far inside the boot the trousers stay at a height: the shaft margin down to
 * `ankleTop`, growing to the ankle margin over the `blendHeight` below it.
 */
export function marginAt(tuck: BootTuck, z: number): number {
  const start = tuck.ankleTop - tuck.blendHeight;
  if (z >= tuck.ankleTop) return tuck.margin;
  if (z <= start) return tuck.marginAnkle;
  const t = (tuck.ankleTop - z) / tuck.blendHeight;
  return tuck.margin + (tuck.marginAnkle - tuck.margin) * t;
}

/** The smallest half axis an ellipse keeps, so a large margin never turns it inside out. */
const MIN_HALF_AXIS = 0.001;

/**
 * Where the tuck moves a bind pose point of a part (spec axes). Points above
 * `rimZ + blendHeight` stay. Below, the point is pulled onto the part's ellipse at its height
 * (the rim's above the rim) shrunk by the margin and, past `rimClear` above the rim, widened by
 * the flare; a point inside stays where it is. Then it is lifted to at least `floor`.
 */
export function tuckPoint(tuck: BootTuck, part: TuckPart, point: SpecPoint): SpecPoint {
  const { x, y, z } = point;
  if (z >= part.rimZ + tuck.blendHeight) return point;
  const ellipse = ellipseAt(part, Math.min(z, part.rimZ));
  const grow = Math.max(0, z - part.rimZ - tuck.rimClear) * tuck.flare;
  const shrink = marginAt(tuck, z) - grow;
  const ax = Math.max(MIN_HALF_AXIS, ellipse.ax - shrink);
  const ay = Math.max(MIN_HALF_AXIS, ellipse.ay - shrink);
  const dx = x - ellipse.cx;
  const dy = y - ellipse.cy;
  const reach = (dx / ax) ** 2 + (dy / ay) ** 2;
  const scale = reach > 1 ? 1 / Math.sqrt(reach) : 1;
  return {
    x: ellipse.cx + dx * scale,
    y: ellipse.cy + dy * scale,
    z: Math.max(z, tuck.floor),
  };
}

/** The part of a tuck that moves the vertices of a bone, by its glTF or three name. */
export function partOfBone(tuck: BootTuck, boneName: string): TuckPart | undefined {
  const key = boneKey(boneName);
  return tuck.parts.find((part) => part.bones.some((bone) => boneKey(bone) === key));
}

/** A model point (glTF axes) in the spec's axes, and back. */
export function toSpec(point: Vec3): SpecPoint {
  return { x: point.x, y: -point.z, z: point.y };
}

export function fromSpec(point: SpecPoint, target: Vec3 = new Vec3()): Vec3 {
  return target.set(point.x, point.z, -point.y);
}

// Matrices of the tuck. The tuck moves vertices by their bind pose and back again, so it works in
// double precision, as three did: PlayCanvas's `Mat4` keeps single precision.

/** A 4x4 matrix in double precision, column-major (the order of `Mat4.data`). */
export type Matrix = Float64Array;

/** A matrix of the numbers of a PlayCanvas matrix. */
export function matrixOf(source: Mat4): Matrix {
  return Float64Array.from(source.data);
}

/** `a * b`. */
export function multiplyMatrices(
  a: Matrix,
  b: Matrix,
  target: Matrix = new Float64Array(16),
): Matrix {
  const result = target === a || target === b ? new Float64Array(16) : target;
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += (a[k * 4 + row] ?? 0) * (b[column * 4 + k] ?? 0);
      result[column * 4 + row] = sum;
    }
  }
  if (result !== target) target.set(result);
  return target;
}

/** The inverse of a matrix, by Gauss-Jordan elimination; all zeros for a singular one. */
export function invertMatrix(m: Matrix, target: Matrix = new Float64Array(16)): Matrix {
  // Rows of [m | I], read from the column-major cells.
  const rows = [0, 1, 2, 3].map((row) => [
    m[row] ?? 0,
    m[4 + row] ?? 0,
    m[8 + row] ?? 0,
    m[12 + row] ?? 0,
    row === 0 ? 1 : 0,
    row === 1 ? 1 : 0,
    row === 2 ? 1 : 0,
    row === 3 ? 1 : 0,
  ]);
  const cell = (row: number, column: number): number => rows[row]?.[column] ?? 0;
  for (let column = 0; column < 4; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < 4; row += 1) {
      if (Math.abs(cell(row, column)) > Math.abs(cell(pivot, column))) pivot = row;
    }
    const lead = cell(pivot, column);
    if (lead === 0) return target.fill(0);
    const swap = rows[pivot];
    const current = rows[column];
    if (swap === undefined || current === undefined) return target.fill(0);
    rows[pivot] = current;
    rows[column] = swap;
    for (let index = 0; index < 8; index += 1) swap[index] = (swap[index] ?? 0) / lead;
    for (let row = 0; row < 4; row += 1) {
      const other = rows[row];
      if (row === column || other === undefined) continue;
      const factor = other[column] ?? 0;
      if (factor === 0) continue;
      for (let index = 0; index < 8; index += 1) {
        other[index] = (other[index] ?? 0) - factor * (swap[index] ?? 0);
      }
    }
  }
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 4; column += 1) target[column * 4 + row] = cell(row, 4 + column);
  }
  return target;
}

/** Moves a point by a matrix, with three's perspective divide (`Vector3.applyMatrix4`). */
export function transformPoint(m: Matrix, point: Vec3): Vec3 {
  const { x, y, z } = point;
  const at = (index: number): number => m[index] ?? 0;
  const w = 1 / (at(3) * x + at(7) * y + at(11) * z + at(15));
  return point.set(
    (at(0) * x + at(4) * y + at(8) * z + at(12)) * w,
    (at(1) * x + at(5) * y + at(9) * z + at(13)) * w,
    (at(2) * x + at(6) * y + at(10) * z + at(14)) * w,
  );
}

/** The bones a mesh instance is skinned to, in the order of its skin's joints. */
function skinBones(instance: MeshInstance, root: GraphNode): readonly (GraphNode | null)[] {
  const bound = instance.skinInstance?.bones;
  if (bound !== undefined && bound.length > 0) return bound;
  return (instance.mesh?.skin?.boneNames ?? []).map((name) => root.findByName(name));
}

/**
 * The bind pose of a skinned mesh instance: for each joint, the matrix that takes a position of
 * the mesh to the model (`root`) frame while the skeleton stands in its rest pose
 * (`rootInverse * bone * inverseBindPose`, the glTF skinning PlayCanvas draws with). Call it
 * before any clip has posed the skeleton. With quantized positions it holds the dequantization
 * too, in the inverse bind matrices.
 */
export function restSkinMatrices(
  instance: MeshInstance,
  root: GraphNode,
  rootInverse: Matrix,
): readonly Matrix[] {
  const inverses = instance.mesh?.skin?.inverseBindPose ?? [];
  return skinBones(instance, root).map((bone, index) => {
    const inverse = inverses[index];
    const rest = multiplyMatrices(
      rootInverse,
      bone === null ? identity() : matrixOf(bone.getWorldTransform()),
    );
    return inverse === undefined ? rest : multiplyMatrices(rest, matrixOf(inverse));
  });
}

function identity(): Matrix {
  return Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

// Scratch values of `tuckedGeometry`.
const BLEND = new Float64Array(16);
const INVERSE = new Float64Array(16);
const POINT = new Vec3();

/**
 * A copy of a skinned mesh with the tuck applied to its bind pose: every vertex whose strongest
 * joint is a bone of a tuck part is moved by `tuckPoint` in the model frame and taken back into
 * the mesh's own (possibly quantized) frame, as float positions. Every other vertex stream, the
 * indices, and the skin are copied as they are. Undefined when the tuck moves no vertex of the
 * mesh. The source mesh is left untouched; the new mesh is the caller's.
 *
 * @param rest `restSkinMatrices` of the mesh instance.
 */
export function tuckedGeometry(
  instance: MeshInstance,
  rest: readonly Matrix[],
  tuck: BootTuck,
): Mesh | undefined {
  const source = instance.mesh;
  if (source === null) return undefined;
  const skin = source.skin;
  const position = floatStream(source, SEMANTIC_POSITION);
  const indices = floatStream(source, SEMANTIC_BLENDINDICES);
  const weights = floatStream(source, SEMANTIC_BLENDWEIGHT);
  if (skin === null || position === undefined || indices === undefined || weights === undefined) {
    return undefined;
  }
  const parts = skin.boneNames.map((name) => partOfBone(tuck, name));
  if (parts.every((part) => part === undefined)) return undefined;

  const count = position.data.length / position.components;
  const array = new Float32Array(count * 3);
  let moved = 0;
  for (let vertex = 0; vertex < count; vertex += 1) {
    const at = vertex * position.components;
    POINT.set(position.data[at] ?? 0, position.data[at + 1] ?? 0, position.data[at + 2] ?? 0);
    array[vertex * 3] = POINT.x;
    array[vertex * 3 + 1] = POINT.y;
    array[vertex * 3 + 2] = POINT.z;
    // The strongest joint decides the part; the bind pose is the weighted blend of the joints.
    let strongest = -1;
    let strongestWeight = 0;
    BLEND.fill(0);
    for (let item = 0; item < 4; item += 1) {
      const weight = weights.data[vertex * weights.components + item] ?? 0;
      if (weight <= 0) continue;
      const joint = indices.data[vertex * indices.components + item] ?? 0;
      const matrix = rest[joint];
      if (matrix === undefined) continue;
      for (let cell = 0; cell < 16; cell += 1) {
        BLEND[cell] = (BLEND[cell] ?? 0) + (matrix[cell] ?? 0) * weight;
      }
      if (weight > strongestWeight) {
        strongestWeight = weight;
        strongest = joint;
      }
    }
    const part = parts[strongest];
    if (part === undefined) continue;
    transformPoint(BLEND, POINT);
    const before = toSpec(POINT);
    const after = tuckPoint(tuck, part, before);
    if (after.x === before.x && after.y === before.y && after.z === before.z) continue;
    transformPoint(invertMatrix(BLEND, INVERSE), fromSpec(after, POINT));
    array[vertex * 3] = POINT.x;
    array[vertex * 3 + 1] = POINT.y;
    array[vertex * 3 + 2] = POINT.z;
    moved += 1;
  }
  if (moved === 0) return undefined;
  return meshWithPositions(source, array, count);
}

/** A copy of a mesh with new float positions: every other stream and the indices as they were. */
function meshWithPositions(source: Mesh, positions: Float32Array, count: number): Mesh {
  const mesh = new Mesh(source.device);
  for (const element of source.vertexBuffer.getFormat().elements) {
    if (element.name === SEMANTIC_POSITION) {
      mesh.setVertexStream(SEMANTIC_POSITION, positions, 3, count);
      continue;
    }
    const raw: number[] = [];
    source.getVertexStream(element.name, raw);
    mesh.setVertexStream(
      element.name,
      raw,
      element.numComponents,
      count,
      element.dataType,
      element.normalize,
      element.asInt,
    );
  }
  const indices: number[] = [];
  if (source.getIndices(indices) > 0) mesh.setIndices(Uint32Array.from(indices));
  mesh.skin = source.skin;
  mesh.update();
  return mesh;
}

/** A skinned mesh of the player the tuck can change, with its bind pose and its own mesh. */
export interface TuckableSkin {
  readonly meshInstance: MeshInstance;
  /** The mesh the instance drew when it was found: the untucked one. */
  readonly original: Mesh;
  readonly rest: readonly Matrix[];
  /** Tucked meshes made so far, by tuck; undefined for a tuck that moves nothing. */
  readonly tucked: Map<BootTuck, Mesh | undefined>;
}

/**
 * The skinned mesh instances under a model root with their bind pose. Call it while the
 * skeleton is in its rest pose, before any clip played: right after the model is instantiated.
 */
export function tuckableSkins(root: Entity): readonly TuckableSkin[] {
  const rootInverse = invertMatrix(matrixOf(root.getWorldTransform()));
  const skins: TuckableSkin[] = [];
  for (const render of root.findComponents('render')) {
    for (const meshInstance of render.meshInstances) {
      const mesh = meshInstance.mesh;
      if (mesh?.skin == null) continue;
      skins.push({
        meshInstance,
        original: mesh,
        rest: restSkinMatrices(meshInstance, root, rootInverse),
        tucked: new Map(),
      });
    }
  }
  return skins;
}

/**
 * Puts the tucked mesh on every skin the tuck changes, made once per skin and tuck.
 *
 * @returns The undo: puts the untucked meshes back.
 */
export function wearTuck(skins: readonly TuckableSkin[], tuck: BootTuck): () => void {
  for (const skin of skins) {
    if (!skin.tucked.has(tuck)) {
      const made = tuckedGeometry(skin.meshInstance, skin.rest, tuck);
      // Held until `disposeTucks`: a mesh instance destroys a mesh nobody else holds.
      made?.incRefCount();
      skin.tucked.set(tuck, made);
    }
    const mesh = skin.tucked.get(tuck);
    if (mesh !== undefined) skin.meshInstance.mesh = mesh;
  }
  return () => {
    for (const skin of skins) skin.meshInstance.mesh = skin.original;
  };
}

/** Frees the tucked meshes made for the skins; the original ones stay. */
export function disposeTucks(skins: readonly TuckableSkin[]): void {
  for (const skin of skins) {
    for (const mesh of skin.tucked.values()) {
      if (mesh === undefined) continue;
      mesh.decRefCount();
      // A mesh instance that still draws it destroys it when it goes.
      if (mesh.refCount < 1) mesh.destroy();
    }
    skin.tucked.clear();
  }
}
