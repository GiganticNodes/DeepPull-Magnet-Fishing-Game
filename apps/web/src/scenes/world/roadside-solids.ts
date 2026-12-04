import {
  RAMP_GROUPS,
  STAIR_GROUPS,
  solidGroups,
} from '../../systems/collision/collision-groups.ts';
import { placeSolid, placeTerraces } from '../../systems/collision/solid-placement.ts';
import { SLOT_SOLIDS, TERRACED_SLOTS } from '../../systems/collision/solid-rules.ts';
import type { SolidGeometry } from '../../systems/collision/solid-shapes.ts';
import type { LotModelId, LotPiece } from '../../systems/placement/roadside-lots.ts';
import { measuredShape, measuredTerraces } from './solid-colliders.ts';
import type { PlacedSolid } from './static-solids.ts';

/**
 * The colliders of the copies of one model on the roadside lots, as Town places its own
 * (`scenes/town/TownSolids.tsx`): a building collides as the terraces of its model (its steps,
 * slabs, walls, and stair wedges, `TERRACED_SLOTS`), anything else by the rule of its slot (`SLOT_SOLIDS`:
 * trunks, posts, boxes, the hulls of parked cars). Bushes, mud, and campfires stay passable.
 * Measured once per loaded model (`source`), placed at every copy. Pure but for that cache.
 */
export function lotPieceSolids(
  model: LotModelId,
  pieces: readonly LotPiece[],
  source: object,
  geometry: () => SolidGeometry | undefined,
): PlacedSolid[] {
  const placed: PlacedSolid[] = [];
  const terraceRule = TERRACED_SLOTS[model];
  if (terraceRule !== undefined) {
    const terraces = measuredTerraces(source, terraceRule, geometry);
    if (terraces.boxes.length > 0) {
      for (const [index, piece] of pieces.entries()) {
        const pose = { x: piece.x, y: piece.y, z: piece.z, yaw: piece.heading, scale: piece.scale };
        for (const [part, terrace] of placeTerraces(terraces, pose).entries()) {
          placed.push({
            key: `lot:${model}:${index}:${terrace.part}:${part}`,
            solid: terrace.solid,
            groups:
              terrace.part === 'ramp'
                ? RAMP_GROUPS
                : terrace.part === 'stair'
                  ? STAIR_GROUPS
                  : solidGroups('bulk'),
          });
        }
      }
      return placed;
    }
  }
  const rule = SLOT_SOLIDS[model];
  if (rule === undefined) return placed;
  const shape = measuredShape(source, rule, geometry);
  if (shape === undefined) return placed;
  for (const [index, piece] of pieces.entries()) {
    const solid = placeSolid(shape, {
      x: piece.x,
      y: piece.y,
      z: piece.z,
      yaw: piece.heading,
      scale: piece.scale,
    });
    if (solid !== undefined) {
      placed.push({ key: `lot:${model}:${index}`, solid, groups: solidGroups(rule.size) });
    }
  }
  return placed;
}
