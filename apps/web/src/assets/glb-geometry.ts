import { MeshoptDecoder } from 'meshoptimizer/decoder';

import type { SolidGeometry } from '../systems/collision/solid-shapes.ts';

/**
 * The triangles of a model file of the asset pipeline, read without a graphics device: the GLB
 * container, its Meshopt compressed buffers (`EXT_meshopt_compression`), quantized positions
 * (`KHR_mesh_quantization`), the node hierarchy, and skins in their bind pose. Only the finest
 * level of detail is read (nodes named `<name>_LOD<n>`, as `model-levels.ts` reads them). The
 * placement checks read the shipped files with it, so they measure what the game draws; the game
 * itself loads models through PlayCanvas. Textures are not read.
 */

/** The parts of the glTF JSON this reader uses. */
export interface GltfJson {
  readonly scene?: number;
  readonly scenes?: readonly { readonly nodes?: readonly number[] }[];
  readonly nodes?: readonly GltfNode[];
  readonly meshes?: readonly { readonly primitives: readonly GltfPrimitive[] }[];
  readonly skins?: readonly {
    readonly joints: readonly number[];
    readonly inverseBindMatrices?: number;
  }[];
  readonly accessors?: readonly GltfAccessor[];
  readonly bufferViews?: readonly GltfBufferView[];
}

export interface GltfNode {
  readonly name?: string;
  readonly mesh?: number;
  readonly skin?: number;
  readonly children?: readonly number[];
  readonly matrix?: readonly number[];
  readonly translation?: readonly number[];
  readonly rotation?: readonly number[];
  readonly scale?: readonly number[];
}

interface GltfPrimitive {
  readonly attributes: Readonly<Record<string, number>>;
  readonly indices?: number;
  readonly mode?: number;
}

interface GltfAccessor {
  readonly bufferView?: number;
  readonly byteOffset?: number;
  readonly componentType: number;
  readonly normalized?: boolean;
  readonly count: number;
  readonly type: string;
}

interface GltfBufferView {
  readonly buffer: number;
  readonly byteOffset?: number;
  readonly byteLength: number;
  readonly byteStride?: number;
  readonly extensions?: {
    readonly EXT_meshopt_compression?: {
      readonly buffer: number;
      readonly byteOffset?: number;
      readonly byteLength: number;
      readonly byteStride: number;
      readonly count: number;
      readonly mode: string;
      readonly filter?: string;
    };
  };
}

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const TRIANGLES = 4;
const LEVEL_NAME = /_LOD(\d+)$/;

const COMPONENTS: Readonly<Record<string, number>> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT4: 16,
};
const COMPONENT_BYTES: Readonly<Record<number, number>> = {
  5120: 1,
  5121: 1,
  5122: 2,
  5123: 2,
  5125: 4,
  5126: 4,
};

export type Matrix = Float64Array;

export function identity(): Matrix {
  const m = new Float64Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

/** a * b, column major as glTF stores matrices. */
export function multiply(a: Matrix, b: ArrayLike<number>): Matrix {
  const out = new Float64Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += (a[k * 4 + row] ?? 0) * (b[column * 4 + k] ?? 0);
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

/** The local matrix of a node: its matrix, or its translation, rotation, and scale. */
export function localMatrix(node: GltfNode): Matrix {
  if (node.matrix !== undefined) return Float64Array.from(node.matrix);
  const [tx = 0, ty = 0, tz = 0] = node.translation ?? [];
  const [qx = 0, qy = 0, qz = 0, qw = 1] = node.rotation ?? [];
  const [sx = 1, sy = 1, sz = 1] = node.scale ?? [];
  const m = new Float64Array(16);
  m[0] = (1 - 2 * (qy * qy + qz * qz)) * sx;
  m[1] = 2 * (qx * qy + qz * qw) * sx;
  m[2] = 2 * (qx * qz - qy * qw) * sx;
  m[4] = 2 * (qx * qy - qz * qw) * sy;
  m[5] = (1 - 2 * (qx * qx + qz * qz)) * sy;
  m[6] = 2 * (qy * qz + qx * qw) * sy;
  m[8] = 2 * (qx * qz + qy * qw) * sz;
  m[9] = 2 * (qy * qz - qx * qw) * sz;
  m[10] = (1 - 2 * (qx * qx + qy * qy)) * sz;
  m[12] = tx;
  m[13] = ty;
  m[14] = tz;
  m[15] = 1;
  return m;
}

/** One component of an accessor element as a float, normalized integers mapped as glTF says. */
function readComponent(view: DataView, at: number, type: number, normalized: boolean): number {
  switch (type) {
    case 5120: {
      const value = view.getInt8(at);
      return normalized ? Math.max(value / 127, -1) : value;
    }
    case 5121: {
      const value = view.getUint8(at);
      return normalized ? value / 255 : value;
    }
    case 5122: {
      const value = view.getInt16(at, true);
      return normalized ? Math.max(value / 32767, -1) : value;
    }
    case 5123: {
      const value = view.getUint16(at, true);
      return normalized ? value / 65535 : value;
    }
    case 5125:
      return view.getUint32(at, true);
    case 5126:
      return view.getFloat32(at, true);
    default:
      throw new RangeError(`Unknown glTF component type ${type}.`);
  }
}

class GlbReader {
  readonly json: GltfJson;
  private readonly binary: Uint8Array;
  private readonly views = new Map<number, Uint8Array>();

  constructor(json: GltfJson, binary: Uint8Array) {
    this.json = json;
    this.binary = binary;
  }

  /** The bytes of a buffer view, decoded when Meshopt compressed. */
  private view(index: number): { readonly bytes: Uint8Array; readonly stride: number | undefined } {
    const view = this.json.bufferViews?.[index];
    if (view === undefined) throw new RangeError(`The GLB has no buffer view ${index}.`);
    let bytes = this.views.get(index);
    if (bytes === undefined) {
      const compressed = view.extensions?.EXT_meshopt_compression;
      if (compressed === undefined) {
        if (view.buffer !== 0) throw new RangeError('Only the GLB binary chunk holds data.');
        const start = view.byteOffset ?? 0;
        bytes = this.binary.subarray(start, start + view.byteLength);
      } else {
        if (compressed.buffer !== 0) throw new RangeError('Only the GLB binary chunk holds data.');
        const start = compressed.byteOffset ?? 0;
        const source = this.binary.subarray(start, start + compressed.byteLength);
        bytes = new Uint8Array(compressed.count * compressed.byteStride);
        MeshoptDecoder.decodeGltfBuffer(
          bytes,
          compressed.count,
          compressed.byteStride,
          source,
          compressed.mode,
          compressed.filter,
        );
      }
      this.views.set(index, bytes);
    }
    return { bytes, stride: view.byteStride };
  }

  /** The elements of an accessor as floats, `components` per element. */
  accessor(index: number): { readonly data: Float64Array; readonly components: number } {
    const accessor = this.json.accessors?.[index];
    if (accessor === undefined) throw new RangeError(`The GLB has no accessor ${index}.`);
    const components = COMPONENTS[accessor.type];
    const size = COMPONENT_BYTES[accessor.componentType];
    if (components === undefined || size === undefined) {
      throw new RangeError(`Unsupported accessor ${accessor.type} of ${accessor.componentType}.`);
    }
    const data = new Float64Array(accessor.count * components);
    if (accessor.bufferView === undefined) return { data, components };
    const { bytes, stride } = this.view(accessor.bufferView);
    const dataView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const step = stride ?? components * size;
    const offset = accessor.byteOffset ?? 0;
    for (let element = 0; element < accessor.count; element += 1) {
      for (let component = 0; component < components; component += 1) {
        data[element * components + component] = readComponent(
          dataView,
          offset + element * step + component * size,
          accessor.componentType,
          accessor.normalized === true,
        );
      }
    }
    return { data, components };
  }
}

/** Splits a GLB file into its JSON and its binary chunk. */
export function parseGlb(file: Uint8Array): GlbReader {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new RangeError('Not a GLB file.');
  let json: GltfJson | undefined;
  let binary: Uint8Array = new Uint8Array(0);
  let at = 12;
  while (at + 8 <= file.byteLength) {
    const length = view.getUint32(at, true);
    const type = view.getUint32(at + 4, true);
    const chunk = file.subarray(at + 8, at + 8 + length);
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(chunk)) as GltfJson;
    else if (type === CHUNK_BIN) binary = chunk;
    at += 8 + length;
  }
  if (json === undefined) throw new RangeError('The GLB has no JSON chunk.');
  return new GlbReader(json, binary);
}

/**
 * The triangles of the finest level of detail of a GLB, in the frame of its scene (meters, +Y
 * up, as the model stands under its placement). Skinned meshes are posed in their bind pose.
 */
export async function glbGeometry(file: Uint8Array): Promise<SolidGeometry> {
  await MeshoptDecoder.ready;
  const reader = parseGlb(file);
  const { json } = reader;
  const nodes = json.nodes ?? [];
  const world = new Map<number, Matrix>();
  const level = new Map<number, number>();
  const visit = (index: number, parent: Matrix, parentLevel: number | undefined) => {
    const node = nodes[index];
    if (node === undefined) return;
    const matrix = multiply(parent, localMatrix(node));
    const match = LEVEL_NAME.exec(node.name ?? '');
    const own = match?.[1] === undefined ? parentLevel : Number(match[1]);
    world.set(index, matrix);
    if (own !== undefined) level.set(index, own);
    for (const child of node.children ?? []) visit(child, matrix, own);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  for (const root of scene?.nodes ?? []) visit(root, identity(), undefined);

  const meshNodes = [...world.keys()].filter((index) => nodes[index]?.mesh !== undefined);
  const finest = Math.min(...meshNodes.map((index) => level.get(index) ?? 0));
  const positions: number[] = [];
  const indices: number[] = [];
  for (const index of meshNodes) {
    if ((level.get(index) ?? 0) !== finest) continue;
    const node = nodes[index];
    const mesh = node?.mesh === undefined ? undefined : json.meshes?.[node.mesh];
    if (node === undefined || mesh === undefined) continue;
    // A skinned vertex is placed by its joints; the node's own transform does not apply.
    const skin = node.skin === undefined ? undefined : json.skins?.[node.skin];
    const jointMatrices =
      skin === undefined
        ? undefined
        : skin.joints.map((joint, slot) => {
            const inverse =
              skin.inverseBindMatrices === undefined
                ? identity()
                : reader
                    .accessor(skin.inverseBindMatrices)
                    .data.subarray(slot * 16, slot * 16 + 16);
            return multiply(world.get(joint) ?? identity(), inverse);
          });
    const nodeMatrix = world.get(index) ?? identity();
    for (const primitive of mesh.primitives) {
      if ((primitive.mode ?? TRIANGLES) !== TRIANGLES) continue;
      const positionIndex = primitive.attributes.POSITION;
      if (positionIndex === undefined) continue;
      const position = reader.accessor(positionIndex);
      const joints =
        jointMatrices === undefined || primitive.attributes.JOINTS_0 === undefined
          ? undefined
          : reader.accessor(primitive.attributes.JOINTS_0);
      const weights =
        joints === undefined || primitive.attributes.WEIGHTS_0 === undefined
          ? undefined
          : reader.accessor(primitive.attributes.WEIGHTS_0);
      const base = positions.length / 3;
      const count = position.data.length / position.components;
      for (let vertex = 0; vertex < count; vertex += 1) {
        const x = position.data[vertex * position.components] ?? 0;
        const y = position.data[vertex * position.components + 1] ?? 0;
        const z = position.data[vertex * position.components + 2] ?? 0;
        let px = 0;
        let py = 0;
        let pz = 0;
        if (jointMatrices !== undefined && joints !== undefined && weights !== undefined) {
          for (let k = 0; k < 4; k += 1) {
            const weight = weights.data[vertex * 4 + k] ?? 0;
            if (weight === 0) continue;
            const m = jointMatrices[joints.data[vertex * 4 + k] ?? 0] ?? identity();
            px += weight * ((m[0] ?? 0) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z + (m[12] ?? 0));
            py += weight * ((m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z + (m[13] ?? 0));
            pz += weight * ((m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 0) * z + (m[14] ?? 0));
          }
        } else {
          const m = nodeMatrix;
          px = (m[0] ?? 0) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z + (m[12] ?? 0);
          py = (m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z + (m[13] ?? 0);
          pz = (m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 0) * z + (m[14] ?? 0);
        }
        positions.push(px, py, pz);
      }
      if (primitive.indices === undefined) {
        for (let vertex = 0; vertex < count; vertex += 1) indices.push(base + vertex);
      } else {
        for (const value of reader.accessor(primitive.indices).data) indices.push(base + value);
      }
    }
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}
