import { solidGroups } from '../../systems/collision/collision-groups.ts';
import { placeSolid } from '../../systems/collision/solid-placement.ts';
import { SLOT_SOLIDS } from '../../systems/collision/solid-rules.ts';
import type { SolidGeometry } from '../../systems/collision/solid-shapes.ts';
import type { DressingModelId } from '../../systems/placement/dressing-models.ts';
import { measuredShape } from './solid-colliders.ts';
import type { PlacedSolid } from './static-solids.ts';

/** A copy of a dressing model where it stands, as the scene draws it. */
export interface DressingCopy {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly scale: number;
}

/**
 * The colliders of the copies of one model of the world's dressing, by the rule of its slot
 * (`SLOT_SOLIDS`: rocks and landmarks by their hull, benches, stalls, tents, canoes, fences, and
 * signs by their box, the lighthouse by its walls, parked cars by their hull). Bushes, mud, and
 * campfires stay passable, as does a copy too low to collide. Measured once per loaded model
 * (`source`), placed at every copy. Pure but for that cache.
 *
 * @param prefix Names the copies' colliders, unique per list of copies.
 */
export function dressingSolids(
  prefix: string,
  model: DressingModelId,
  copies: readonly DressingCopy[],
  source: object,
  geometry: () => SolidGeometry | undefined,
): PlacedSolid[] {
  const rule = SLOT_SOLIDS[model];
  if (rule === undefined) return [];
  const shape = measuredShape(source, rule, geometry);
  if (shape === undefined) return [];
  const placed: PlacedSolid[] = [];
  for (const [index, copy] of copies.entries()) {
    const solid = placeSolid(shape, {
      x: copy.x,
      y: copy.y,
      z: copy.z,
      yaw: copy.heading,
      scale: copy.scale,
    });
    if (solid !== undefined) {
      placed.push({ key: `${prefix}:${model}:${index}`, solid, groups: solidGroups(rule.size) });
    }
  }
  return placed;
}
