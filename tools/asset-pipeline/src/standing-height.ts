import type { Document, Node } from '@gltf-transform/core';

import { transformPoint } from './optimize/verify.ts';
import { emptyBounds, extendBounds, lodOf, toBounds, type Bounds } from './optimize/stats.ts';

/**
 * How tall each person and animal model stands, in meters, from the soles (or paws) to the top of
 * the head, hat, ears, horns, or antlers, in its rest pose: the range a real person or animal of
 * that kind has. A model outside its range reads as a doll or a giant next to the benches, doors,
 * and the other people (the kid at 1.35 m with a toddler's head looked like one), so the pipeline
 * refuses to ship it.
 */
export const STANDING_HEIGHTS: Readonly<Record<string, readonly [number, number]>> = {
  // People: men about 1.70 to 1.82 m, women about 1.60 to 1.78 m (the mechanic is a tall, strong
  // woman, 1.78 m with her cap), the kid a child of ten to twelve.
  player: [1.7, 1.82],
  merchant: [1.68, 1.8],
  mechanic: [1.62, 1.8],
  'fuel-attendant': [1.68, 1.82],
  curator: [1.6, 1.76],
  'street-vendor': [1.58, 1.72],
  angler: [1.62, 1.78],
  kid: [1.4, 1.45],
  // Animals, standing: the head or ear tips (the deer's antlers, the buffalo's horns).
  chicken: [0.3, 0.45],
  duck: [0.28, 0.45],
  // A tan spitz village dog: 0.9 m nose to buttock makes it an Akita sized one (withers about
  // 0.61 m); kept, but no taller.
  dog: [0.6, 0.95],
  // A domestic cat: ear tips 0.30 to 0.38 m (its shoulder 0.23 to 0.28 m).
  cat: [0.3, 0.38],
  'mouse-deer': [0.3, 0.5],
  deer: [1.5, 2.0],
  'water-buffalo': [1.5, 2.0],
  macaque: [0.4, 0.65],
  eagle: [0.5, 0.8],
  kingfisher: [0.12, 0.2],
  'monitor-lizard': [0.3, 0.55],
};

/**
 * The vertical extent of a model in its rest pose, in meters (glTF Y up): the first level of
 * detail when the model has levels, else every mesh. Skinned meshes are placed by their joints
 * (joint world matrix times inverse bind matrix, blended by the weights), as the engine draws them
 * without an animation; other meshes by their node's world matrix.
 */
export function restBounds(document: Document): Bounds | undefined {
  const nodes = document
    .getRoot()
    .listNodes()
    .filter((node) => node.getMesh() !== null);
  const firstLevel = nodes.filter((node) => lodOf(node) === 'LOD0');
  const box = emptyBounds();
  for (const node of firstLevel.length > 0 ? firstLevel : nodes) extendNode(box, node);
  return toBounds(box);
}

/** The height a model stands: the top of its rest bounds above their bottom, in meters. */
export function standingHeight(document: Document): number | undefined {
  const bounds = restBounds(document);
  return bounds === undefined ? undefined : bounds.max[1] - bounds.min[1];
}

/** Multiplies two column major 4 x 4 matrices: a times b. */
function multiply(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += (a[k * 4 + row] ?? 0) * (b[column * 4 + k] ?? 0);
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

function extendNode(box: number[], node: Node): void {
  const mesh = node.getMesh();
  if (mesh === null) return;
  const skin = node.getSkin();
  const inverseBind = skin?.getInverseBindMatrices() ?? null;
  const joints =
    skin === null || inverseBind === null
      ? undefined
      : skin
          .listJoints()
          .map((joint, index) =>
            multiply(
              joint.getWorldMatrix(),
              inverseBind.getElement(index, new Array<number>(16).fill(0)),
            ),
          );
  const world = node.getWorldMatrix();
  const point = [0, 0, 0];
  const index = [0, 0, 0, 0];
  const weight = [0, 0, 0, 0];
  for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute('POSITION');
    if (position === null) continue;
    const jointIds = primitive.getAttribute('JOINTS_0');
    const weights = primitive.getAttribute('WEIGHTS_0');
    for (let i = 0; i < position.getCount(); i += 1) {
      position.getElement(i, point);
      if (joints === undefined || jointIds === null || weights === null) {
        extendBounds(box, transformPoint(world, point));
        continue;
      }
      jointIds.getElement(i, index);
      weights.getElement(i, weight);
      const placed = [0, 0, 0];
      let total = 0;
      for (let k = 0; k < 4; k += 1) {
        const w = weight[k] ?? 0;
        const matrix = joints[index[k] ?? 0];
        if (w <= 0 || matrix === undefined) continue;
        const moved = transformPoint(matrix, point);
        for (let axis = 0; axis < 3; axis += 1)
          placed[axis] = (placed[axis] ?? 0) + w * (moved[axis] ?? 0);
        total += w;
      }
      if (total > 0)
        extendBounds(
          box,
          placed.map((value) => value / total),
        );
    }
  }
}

/**
 * The problem with a slot's standing height, or undefined when it is within its range (or the
 * slot has none).
 */
export function standingHeightProblem(
  slot: string | null,
  height: number | undefined,
): string | undefined {
  if (slot === null) return undefined;
  const range = STANDING_HEIGHTS[slot];
  if (range === undefined) return undefined;
  if (height === undefined) return `${slot} has no geometry to measure its standing height.`;
  const [low, high] = range;
  if (height >= low && height <= high) return undefined;
  return `${slot} stands ${height.toFixed(3)} m tall in its rest pose; a real one stands ${low.toFixed(2)} to ${high.toFixed(2)} m.`;
}
