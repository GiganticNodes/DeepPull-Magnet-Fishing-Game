import type { Document, Mesh, mat4 } from '@gltf-transform/core';

import { QUANTIZATION_BITS, type QuantizeSummary } from './quantize.ts';
import {
  emptyBounds,
  extendBounds,
  meshPositionBounds,
  toBounds,
  type Bounds,
  type GeometryStats,
} from './stats.ts';

/** The geometry facts of a document that the written file must reproduce. */
export interface GeometryReference {
  readonly stats: GeometryStats;
  /** Local bounds per mesh, in `listMeshes()` order. */
  readonly meshBounds: readonly (Bounds | undefined)[];
  /** World bounds per unskinned mesh node, by node name. */
  readonly staticWorldBounds: ReadonlyMap<string, Bounds>;
  /** Bounds of each skinned node's positions under its first inverse bind matrix, by node name. */
  readonly skinnedBindBounds: ReadonlyMap<string, Bounds>;
}

/** A column major 4 x 4 matrix applied to a point. */
export function transformPoint(
  matrix: mat4 | readonly number[],
  point: readonly number[],
): number[] {
  const [x = 0, y = 0, z = 0] = point;
  const m = (index: number) => matrix[index] ?? 0;
  return [
    m(0) * x + m(4) * y + m(8) * z + m(12),
    m(1) * x + m(5) * y + m(9) * z + m(13),
    m(2) * x + m(6) * y + m(10) * z + m(14),
  ];
}

function boundsOf(
  mesh: Mesh,
  matrix: mat4,
  dequantize?: (point: number[]) => number[],
): Bounds | undefined {
  const box = emptyBounds();
  const element = [0, 0, 0];
  for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute('POSITION');
    if (position === null) continue;
    for (let i = 0; i < position.getCount(); i += 1) {
      position.getElement(i, element);
      extendBounds(
        box,
        transformPoint(matrix, dequantize === undefined ? element : dequantize(element)),
      );
    }
  }
  return toBounds(box);
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as unknown as mat4;

/** Captures the facts to compare against, before quantization changes the encoding. */
export function captureReference(document: Document, stats: GeometryStats): GeometryReference {
  const root = document.getRoot();
  const staticWorldBounds = new Map<string, Bounds>();
  const skinnedBindBounds = new Map<string, Bounds>();
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (mesh === null) continue;
    const skin = node.getSkin();
    if (skin === null) {
      const bounds = boundsOf(mesh, node.getWorldMatrix());
      if (bounds !== undefined) staticWorldBounds.set(node.getName(), bounds);
      continue;
    }
    const inverseBind = skin.getInverseBindMatrices();
    if (inverseBind === null || inverseBind.getCount() === 0) continue;
    const bounds = boundsOf(
      mesh,
      inverseBind.getElement(0, new Array<number>(16).fill(0)) as unknown as mat4,
    );
    if (bounds !== undefined) skinnedBindBounds.set(node.getName(), bounds);
  }
  return {
    stats,
    meshBounds: root.listMeshes().map((mesh) => meshPositionBounds(mesh)),
    staticWorldBounds,
    skinnedBindBounds,
  };
}

function boundsError(a: Bounds, b: Bounds): number {
  let error = 0;
  for (let axis = 0; axis < 3; axis += 1) {
    error = Math.max(
      error,
      Math.abs((a.min[axis] ?? 0) - (b.min[axis] ?? 0)),
      Math.abs((a.max[axis] ?? 0) - (b.max[axis] ?? 0)),
    );
  }
  return error;
}

function extent(bounds: Bounds): number {
  return Math.max(...[0, 1, 2].map((axis) => (bounds.max[axis] ?? 0) - (bounds.min[axis] ?? 0)));
}

function same(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export interface VerificationResult {
  /** Largest bounds difference of a mesh in its own space, in meters. */
  readonly maxPositionError: number;
  readonly problems: readonly string[];
}

/**
 * Compares the written document with the reference: triangles per level of detail, mesh node
 * names, animations, the local bounds of every mesh within the quantization step, and world
 * and bind space bounds within 0.2 % of the extent (which catches a dequantization transform
 * that was not applied to a node or skin).
 */
export function verifyWritten(
  reference: GeometryReference,
  written: Document,
  writtenStats: GeometryStats,
  quantized: QuantizeSummary,
): VerificationResult {
  const problems: string[] = [];
  const { stats } = reference;
  if (writtenStats.triangles !== stats.triangles) {
    problems.push(`triangles changed from ${stats.triangles} to ${writtenStats.triangles}`);
  }
  if (JSON.stringify(writtenStats.lods) !== JSON.stringify(stats.lods)) {
    problems.push(
      `triangles per LOD changed from ${JSON.stringify(stats.lods)} to ${JSON.stringify(writtenStats.lods)}`,
    );
  }
  if (!same(writtenStats.meshNodes, stats.meshNodes)) problems.push('the mesh node names changed');
  if (!same(writtenStats.animations, stats.animations)) problems.push('the animations changed');

  const meshes = written.getRoot().listMeshes();
  if (meshes.length !== reference.meshBounds.length) {
    problems.push(`mesh count changed from ${reference.meshBounds.length} to ${meshes.length}`);
  }
  let maxPositionError = 0;
  for (const [index, mesh] of meshes.entries()) {
    const expected = reference.meshBounds[index];
    if (expected === undefined) continue;
    const dequantization = quantized.meshes[index] ?? null;
    const actual = boundsOf(
      mesh,
      IDENTITY,
      dequantization === null
        ? undefined
        : (point) =>
            point.map(
              (value, axis) => (dequantization.offset[axis] ?? 0) + dequantization.scale * value,
            ),
    );
    if (actual === undefined) {
      problems.push(`mesh ${mesh.getName()} lost its positions`);
      continue;
    }
    const error = boundsError(expected, actual);
    maxPositionError = Math.max(maxPositionError, error);
    const step =
      dequantization === null
        ? 0
        : dequantization.scale / (2 ** (QUANTIZATION_BITS.position - 1) - 1);
    if (error > step + 1e-6 * Math.max(1, extent(expected))) {
      problems.push(
        `mesh ${mesh.getName()} moved by ${error.toExponential(2)} m (step ${step.toExponential(2)} m)`,
      );
    }
  }

  const tolerance = (bounds: Bounds) => 0.002 * extent(bounds) + 1e-6;
  for (const node of written.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (mesh === null) continue;
    const skin = node.getSkin();
    if (skin === null) {
      const expected = reference.staticWorldBounds.get(node.getName());
      const actual = boundsOf(mesh, node.getWorldMatrix());
      if (
        expected !== undefined &&
        actual !== undefined &&
        boundsError(expected, actual) > tolerance(expected)
      ) {
        problems.push(`node ${node.getName()} is placed differently in the world`);
      }
      continue;
    }
    const expected = reference.skinnedBindBounds.get(node.getName());
    const inverseBind = skin.getInverseBindMatrices();
    if (expected === undefined || inverseBind === null || inverseBind.getCount() === 0) continue;
    const actual = boundsOf(
      mesh,
      inverseBind.getElement(0, new Array<number>(16).fill(0)) as unknown as mat4,
    );
    if (actual !== undefined && boundsError(expected, actual) > tolerance(expected)) {
      problems.push(`skinned node ${node.getName()} binds differently`);
    }
  }
  return { maxPositionError, problems };
}
