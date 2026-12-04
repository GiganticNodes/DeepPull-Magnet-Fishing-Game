import {
  BufferAttribute,
  Matrix4,
  SkinnedMesh,
  Vector3,
  type BufferGeometry,
  type InterleavedBufferAttribute,
  type Object3D,
} from 'three';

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
export function toSpec(point: Vector3): SpecPoint {
  return { x: point.x, y: -point.z, z: point.y };
}

export function fromSpec(point: SpecPoint, target: Vector3 = new Vector3()): Vector3 {
  return target.set(point.x, point.z, -point.y);
}

/**
 * The bind pose of a skinned mesh: for each joint, the matrix that takes a position of the mesh
 * to the model (`root`) frame while the skeleton stands in its rest pose. Call it before any
 * clip has posed the skeleton. With quantized positions it holds the dequantization too.
 */
export function restSkinMatrices(mesh: SkinnedMesh, rootInverse: Matrix4): readonly Matrix4[] {
  return mesh.skeleton.bones.map((bone, index) =>
    new Matrix4()
      .multiplyMatrices(rootInverse, bone.matrixWorld)
      .multiply(mesh.skeleton.boneInverses[index] ?? new Matrix4())
      .multiply(mesh.bindMatrix),
  );
}

function component(
  attribute: BufferAttribute | InterleavedBufferAttribute,
  index: number,
  item: number,
): number {
  return attribute.getComponent(index, item);
}

// Scratch values of `tuckedGeometry`.
const BLEND = new Matrix4();
const INVERSE = new Matrix4();
const POINT = new Vector3();

/**
 * A copy of a skinned mesh's geometry with the tuck applied to its bind pose: every vertex
 * whose strongest joint is a bone of a tuck part is moved by `tuckPoint` in the model frame and
 * taken back into the mesh's own (possibly quantized) frame, as float positions. Undefined when
 * the tuck moves no vertex of the mesh. The source geometry is left untouched.
 *
 * @param rest `restSkinMatrices` of the mesh.
 */
export function tuckedGeometry(
  mesh: SkinnedMesh,
  rest: readonly Matrix4[],
  tuck: BootTuck,
): BufferGeometry | undefined {
  const source = mesh.geometry;
  const position = source.getAttribute('position') as
    BufferAttribute | InterleavedBufferAttribute | undefined;
  const indices = source.getAttribute('skinIndex') as
    BufferAttribute | InterleavedBufferAttribute | undefined;
  const weights = source.getAttribute('skinWeight') as
    BufferAttribute | InterleavedBufferAttribute | undefined;
  if (position === undefined || indices === undefined || weights === undefined) return undefined;
  const parts = mesh.skeleton.bones.map((bone) => partOfBone(tuck, bone.name));
  if (parts.every((part) => part === undefined)) return undefined;

  const array = new Float32Array(position.count * 3);
  let moved = 0;
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    POINT.fromBufferAttribute(position, vertex);
    array[vertex * 3] = POINT.x;
    array[vertex * 3 + 1] = POINT.y;
    array[vertex * 3 + 2] = POINT.z;
    // The strongest joint decides the part; the bind pose is the weighted blend of the joints.
    let strongest = -1;
    let strongestWeight = 0;
    BLEND.set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    for (let item = 0; item < 4; item += 1) {
      const weight = component(weights, vertex, item);
      if (weight <= 0) continue;
      const joint = component(indices, vertex, item);
      const matrix = rest[joint];
      if (matrix === undefined) continue;
      for (let cell = 0; cell < 16; cell += 1) {
        BLEND.elements[cell] = (BLEND.elements[cell] ?? 0) + (matrix.elements[cell] ?? 0) * weight;
      }
      if (weight > strongestWeight) {
        strongestWeight = weight;
        strongest = joint;
      }
    }
    const part = parts[strongest];
    if (part === undefined) continue;
    POINT.applyMatrix4(BLEND);
    const before = toSpec(POINT);
    const after = tuckPoint(tuck, part, before);
    if (after.x === before.x && after.y === before.y && after.z === before.z) continue;
    fromSpec(after, POINT).applyMatrix4(INVERSE.copy(BLEND).invert());
    array[vertex * 3] = POINT.x;
    array[vertex * 3 + 1] = POINT.y;
    array[vertex * 3 + 2] = POINT.z;
    moved += 1;
  }
  if (moved === 0) return undefined;
  const geometry = source.clone();
  geometry.setAttribute('position', new BufferAttribute(array, 3));
  return geometry;
}

/** A skinned mesh of the player the tuck can change, with its bind pose and its own geometry. */
export interface TuckableSkin {
  readonly mesh: SkinnedMesh;
  /** The geometry the mesh had when it was found: the untucked one. */
  readonly original: BufferGeometry;
  readonly rest: readonly Matrix4[];
  /** Tucked geometries made so far, by tuck; undefined for a tuck that moves nothing. */
  readonly tucked: Map<BootTuck, BufferGeometry | undefined>;
}

/**
 * The skinned meshes under a model root with their bind pose. Call it while the skeleton is in
 * its rest pose, before any clip played: right after the model is loaded or cloned.
 */
export function tuckableSkins(root: Object3D): readonly TuckableSkin[] {
  root.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  const skins: TuckableSkin[] = [];
  root.traverse((object) => {
    if (!(object instanceof SkinnedMesh)) return;
    const mesh = object as SkinnedMesh;
    skins.push({
      mesh,
      original: mesh.geometry,
      rest: restSkinMatrices(mesh, rootInverse),
      tucked: new Map(),
    });
  });
  return skins;
}

/**
 * Puts the tucked geometry on every skin the tuck changes, made once per skin and tuck.
 *
 * @returns The undo: puts the untucked geometries back.
 */
export function wearTuck(skins: readonly TuckableSkin[], tuck: BootTuck): () => void {
  for (const skin of skins) {
    if (!skin.tucked.has(tuck)) skin.tucked.set(tuck, tuckedGeometry(skin.mesh, skin.rest, tuck));
    const geometry = skin.tucked.get(tuck);
    if (geometry !== undefined) skin.mesh.geometry = geometry;
  }
  return () => {
    for (const skin of skins) skin.mesh.geometry = skin.original;
  };
}

/** Frees the tucked geometries made for the skins; the original ones stay. */
export function disposeTucks(skins: readonly TuckableSkin[]): void {
  for (const skin of skins) {
    for (const geometry of skin.tucked.values()) geometry?.dispose();
    skin.tucked.clear();
  }
}
