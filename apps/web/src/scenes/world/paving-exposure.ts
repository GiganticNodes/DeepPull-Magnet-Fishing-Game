import { groundKindAt } from '../../systems/terrain/ground-kind.ts';

/**
 * Whether the ground at a point is open ground a paving edge may fray into (bug 112): the grass
 * of the fields and Town's lawns, or a lake area's own ground. Where a road, its shoulder, or
 * other paving lies there instead, the edge next to it stays whole (`paving-mesh.ts`). Read
 * from the drawn ground (`ground-kind.ts`). Pure.
 */
export function openGround(x: number, z: number): boolean {
  const kind = groundKindAt(x, z);
  return kind === 'field' || kind === 'lake';
}
