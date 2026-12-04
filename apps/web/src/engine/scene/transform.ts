import { Quat, type GraphNode } from 'playcanvas';

import { quatFromEuler } from '../math/euler.ts';

/**
 * A transform as three's JSX gave it (`position`, `rotation` in radians with three's default
 * Euler order XYZ, `scale` as a number or a tuple), applied to a PlayCanvas node. The engine's
 * `Group` and `MeshEntity` take these props, so ported JSX keeps its numbers. `@playcanvas/react`'s
 * own `Entity` takes `rotation` in degrees in PlayCanvas's order instead (see `euler.ts`).
 */
export interface TransformProps {
  readonly position?: readonly [number, number, number];
  readonly rotation?: readonly [number, number, number];
  readonly scale?: number | readonly [number, number, number];
}

const TURN = new Quat();

export function applyPosition(node: GraphNode, position: TransformProps['position']): void {
  const [x, y, z] = position ?? [0, 0, 0];
  node.setLocalPosition(x, y, z);
}

export function applyRotation(node: GraphNode, rotation: TransformProps['rotation']): void {
  const [x, y, z] = rotation ?? [0, 0, 0];
  node.setLocalRotation(quatFromEuler(TURN, x, y, z, 'XYZ'));
}

export function applyScale(node: GraphNode, scale: TransformProps['scale']): void {
  if (scale === undefined) node.setLocalScale(1, 1, 1);
  else if (typeof scale === 'number') node.setLocalScale(scale, scale, scale);
  else node.setLocalScale(scale[0], scale[1], scale[2]);
}
