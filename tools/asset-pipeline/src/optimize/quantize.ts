import {
  AnimationChannel,
  MathUtils,
  Node,
  type Accessor,
  type Document,
  type GLTF,
  type Mesh,
  type Primitive,
  type Skin,
  type TypedArray,
  type mat4,
  type vec3,
} from '@gltf-transform/core';
import { KHRMeshQuantization } from '@gltf-transform/extensions';

import { meshPositionBounds } from './stats.ts';

/**
 * Bits of precision per attribute. Positions are snapped to a 14 bit grid inside int16 storage
 * (the default of glTF Transform and gltfpack): a 6 m prop lands on a 0.4 mm grid. Normals and
 * tangents use int8, UVs a 12 bit grid in uint16 (a quarter texel at 1024 px), vertex colors and
 * skin weights uint8.
 */
export const QUANTIZATION_BITS = {
  position: 14,
  normal: 8,
  texcoord: 12,
  color: 8,
  weight: 8,
} as const;

// glTF accessor component types (glTF 2.0 section 5.1.3).
const BYTE: GLTF.AccessorComponentType = 5120;
const UNSIGNED_BYTE: GLTF.AccessorComponentType = 5121;
const SHORT: GLTF.AccessorComponentType = 5122;
const UNSIGNED_SHORT: GLTF.AccessorComponentType = 5123;
const FLOAT: GLTF.AccessorComponentType = 5126;
const TRS_PATHS: ReadonlySet<string> = new Set(['translation', 'rotation', 'scale']);

/** Local position = offset + scale * q, with q the decoded int16 value in [-1, 1]. */
export interface Dequantization {
  readonly offset: vec3;
  readonly scale: number;
}

export interface QuantizeSummary {
  /** One entry per mesh, in `listMeshes()` order: null where positions stay float. */
  readonly meshes: readonly (Dequantization | null)[];
  /** Why the positions of a mesh stay float, one line per such mesh. */
  readonly floatPositions: readonly string[];
}

/** Column major 4 x 4 product a * b. */
export function multiplyMat4(a: mat4, b: mat4): mat4 {
  const out = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += (a[k * 4 + row] ?? 0) * (b[column * 4 + k] ?? 0);
      out[column * 4 + row] = sum;
    }
  }
  return out as unknown as mat4;
}

/** The matrix that maps quantized positions back to local positions. */
export function dequantizationMatrix({ offset, scale }: Dequantization): mat4 {
  // prettier-ignore
  return [
    scale, 0, 0, 0,
    0, scale, 0, 0,
    0, 0, scale, 0,
    offset[0], offset[1], offset[2], 1,
  ] as unknown as mat4;
}

function isIdentity(matrix: mat4): boolean {
  return matrix.every((value, index) => Math.abs(value - (index % 5 === 0 ? 1 : 0)) < 1e-9);
}

/** Snaps a value in [-1, 1] (signed) or [0, 1] to a grid of the given bits. */
export function snapToBits(value: number, bits: number, signed: boolean): number {
  const steps = signed ? 2 ** (bits - 1) - 1 : 2 ** bits - 1;
  const clamped = Math.min(1, Math.max(signed ? -1 : 0, value));
  return Math.round(clamped * steps) / steps;
}

function encodeArray(
  accessor: Accessor,
  componentType: GLTF.AccessorComponentType,
  map: (value: number, component: number, element: number) => number,
): Accessor {
  const size = accessor.getElementSize();
  const count = accessor.getCount();
  const target: TypedArray =
    componentType === BYTE
      ? new Int8Array(count * size)
      : componentType === UNSIGNED_BYTE
        ? new Uint8Array(count * size)
        : componentType === SHORT
          ? new Int16Array(count * size)
          : new Uint16Array(count * size);
  const element = new Array<number>(size).fill(0);
  for (let i = 0; i < count; i += 1) {
    accessor.getElement(i, element);
    for (let k = 0; k < size; k += 1) {
      target[i * size + k] = MathUtils.encodeNormalizedInt(
        map(element[k] ?? 0, k, i),
        componentType,
      );
    }
  }
  return accessor.clone().setArray(target).setNormalized(true);
}

function valueRange(accessor: Accessor): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  const element = new Array<number>(accessor.getElementSize()).fill(0);
  for (let i = 0; i < accessor.getCount(); i += 1) {
    accessor.getElement(i, element);
    for (const value of element) {
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  return [min, max];
}

/** Skin weights as uint8 that sum to exactly 255 per vertex (largest remainder rounding). */
function quantizeWeights(accessor: Accessor): Accessor {
  const size = accessor.getElementSize();
  const count = accessor.getCount();
  const target = new Uint8Array(count * size);
  const element = new Array<number>(size).fill(0);
  for (let i = 0; i < count; i += 1) {
    accessor.getElement(i, element);
    const total = element.reduce((sum, value) => sum + Math.max(0, value), 0);
    if (total <= 0) continue;
    const scaled = element.map((value) => (Math.max(0, value) / total) * 255);
    const floors = scaled.map(Math.floor);
    let remainder = 255 - floors.reduce((sum, value) => sum + value, 0);
    const order = scaled
      .map((value, k) => ({ k, fraction: value - Math.floor(value) }))
      .sort((a, b) => b.fraction - a.fraction || a.k - b.k);
    for (const { k } of order) {
      if (remainder <= 0) break;
      floors[k] = (floors[k] ?? 0) + 1;
      remainder -= 1;
    }
    for (let k = 0; k < size; k += 1) target[i * size + k] = floors[k] ?? 0;
  }
  return accessor.clone().setArray(target).setNormalized(true);
}

/** Why a mesh's positions cannot take a dequantization transform, or undefined when they can. */
function positionBlocker(mesh: Mesh): string | undefined {
  const primitives = mesh.listPrimitives();
  if (primitives.some((primitive) => primitive.listTargets().length > 0))
    return 'it has morph targets';
  for (const primitive of primitives) {
    const position = primitive.getAttribute('POSITION');
    if (position === null) return 'a primitive has no POSITION';
    if (position.getComponentType() !== FLOAT) return 'its positions are not float';
  }
  for (const parent of mesh.listParents()) {
    if (!(parent instanceof Node)) continue;
    if (parent.getExtension('EXT_mesh_gpu_instancing') !== null)
      return 'its node uses GPU instancing';
    if (parent.getSkin() !== null) {
      // three.js binds a skin with the mesh's world matrix; the inverse bind matrices can carry
      // the dequantization exactly only while that matrix is the identity.
      if (!isIdentity(parent.getWorldMatrix()))
        return `its skinned node ${parent.getName()} is transformed`;
      continue;
    }
    if (parent.listChildren().length > 0) return `its node ${parent.getName()} has children`;
    const animated = parent
      .listParents()
      .some((p) => p instanceof AnimationChannel && TRS_PATHS.has(p.getTargetPath() ?? ''));
    if (animated) return `its node ${parent.getName()} is animated`;
  }
  return undefined;
}

function transformSkin(skin: Skin, matrix: mat4): Skin {
  const inverseBindMatrices = skin.getInverseBindMatrices();
  const clone = skin.clone();
  if (inverseBindMatrices === null) return clone;
  const updated = inverseBindMatrices.clone();
  const element = new Array<number>(16).fill(0);
  for (let i = 0; i < updated.getCount(); i += 1) {
    updated.getElement(i, element);
    updated.setElement(i, multiplyMat4(element as unknown as mat4, matrix));
  }
  return clone.setInverseBindMatrices(updated);
}

function quantizePositions(mesh: Mesh): Dequantization {
  const bounds = meshPositionBounds(mesh);
  const min = bounds?.min ?? [0, 0, 0];
  const max = bounds?.max ?? [0, 0, 0];
  const offset: vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const extent = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
  const dequantization: Dequantization = { offset, scale: extent > 0 ? extent : 1 };
  const matrix = dequantizationMatrix(dequantization);

  for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute('POSITION');
    if (position === null) continue;
    primitive.setAttribute(
      'POSITION',
      encodeArray(position, SHORT, (value, axis) =>
        snapToBits(
          (value - (offset[axis] ?? 0)) / dequantization.scale,
          QUANTIZATION_BITS.position,
          true,
        ),
      ),
    );
  }

  const skins = new Map<Skin, Skin>();
  for (const parent of mesh.listParents()) {
    if (!(parent instanceof Node)) continue;
    const skin = parent.getSkin();
    if (skin !== null) {
      let transformed = skins.get(skin);
      if (transformed === undefined) {
        transformed = transformSkin(skin, matrix);
        skins.set(skin, transformed);
      }
      parent.setSkin(transformed);
    } else {
      parent.setMatrix(multiplyMat4(parent.getMatrix(), matrix));
    }
  }
  return dequantization;
}

function quantizeOtherAttributes(primitive: Primitive): void {
  for (const semantic of primitive.listSemantics()) {
    const attribute = primitive.getAttribute(semantic);
    if (attribute === null) continue;
    const type = attribute.getComponentType();
    if (semantic === 'NORMAL' || semantic === 'TANGENT') {
      if (type !== FLOAT || primitive.listTargets().length > 0) continue;
      primitive.setAttribute(
        semantic,
        encodeArray(attribute, BYTE, (value) => Math.min(1, Math.max(-1, value))),
      );
    } else if (semantic.startsWith('TEXCOORD_')) {
      if (type !== FLOAT) continue;
      const [min, max] = valueRange(attribute);
      if (min < 0 || max > 1) continue; // Outside [0, 1] needs KHR_texture_transform: kept float.
      primitive.setAttribute(
        semantic,
        encodeArray(attribute, UNSIGNED_SHORT, (value) =>
          snapToBits(value, QUANTIZATION_BITS.texcoord, false),
        ),
      );
    } else if (semantic.startsWith('COLOR_')) {
      if (type === UNSIGNED_BYTE) continue;
      if (type === FLOAT && valueRange(attribute)[1] > 1) continue; // HDR colors stay float.
      primitive.setAttribute(
        semantic,
        encodeArray(attribute, UNSIGNED_BYTE, (value) => Math.min(1, Math.max(0, value))),
      );
    } else if (semantic.startsWith('WEIGHTS_')) {
      if (type === UNSIGNED_BYTE) continue;
      primitive.setAttribute(semantic, quantizeWeights(attribute));
    } else if (semantic.startsWith('JOINTS_')) {
      if (type === UNSIGNED_BYTE) continue;
      const [, max] = valueRange(attribute);
      const source = attribute.getArray();
      if (max < 256 && source !== null)
        primitive.setAttribute(semantic, attribute.clone().setArray(Uint8Array.from(source)));
    }
  }
}

/**
 * Quantizes vertex attributes with KHR_mesh_quantization. The dequantization of positions goes
 * into the mesh's node matrix, or into the inverse bind matrices of a skinned mesh; meshes
 * whose nodes are animated, have children, or are instanced keep float positions (no such
 * mesh exists in the current exports, and the summary names any that does).
 */
export function quantizeAll(document: Document): QuantizeSummary {
  const meshes: (Dequantization | null)[] = [];
  const floatPositions: string[] = [];
  for (const mesh of document.getRoot().listMeshes()) {
    const blocker = positionBlocker(mesh);
    if (blocker === undefined) meshes.push(quantizePositions(mesh));
    else {
      meshes.push(null);
      floatPositions.push(`${mesh.getName()}: ${blocker}`);
    }
    for (const primitive of mesh.listPrimitives()) quantizeOtherAttributes(primitive);
  }

  const needsExtension = document
    .getRoot()
    .listMeshes()
    .flatMap((mesh) => mesh.listPrimitives())
    .some((primitive) =>
      ['POSITION', 'NORMAL', 'TANGENT'].some((semantic) => {
        const attribute = primitive.getAttribute(semantic);
        return attribute !== null && attribute.getComponentType() !== FLOAT;
      }),
    );
  if (needsExtension) document.createExtension(KHRMeshQuantization).setRequired(true);
  return { meshes, floatPositions };
}
