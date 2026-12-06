import type { LotPaving, RoadsideLot } from '../../systems/placement/roadside-lots.ts';
import { PAVING_TOP, WAY_TOP } from '../../systems/terrain/ground-layers.ts';
import type { Part } from '../town/kit.ts';
import { PAVING_LOOKS, type PavingKind } from './paving-look.ts';
import { pavingPieceOfPart, type PavingPiece } from './paving-mesh.ts';

/**
 * The paving of the roadside lots as kit parts: thin slabs of asphalt, concrete, gravel, or
 * packed earth on the graded ground, under the road surface where they meet it, and the drawn
 * paving made from them (`paving-mesh.ts`). Pure.
 */

/**
 * Thickness of a paving slab above the ground, by kind: every slab lies one layer under the road
 * that crosses its road end, and the ways (footpaths, driveways, and the farms' packed earth
 * driveways) one layer under a forecourt they run onto, so no two surfaces ever share a height
 * where they overlap (`ground-layers.ts`).
 */
export const LOT_PAVING_HEIGHT: Readonly<Record<LotPaving['kind'], number>> = {
  driveway: WAY_TOP,
  path: WAY_TOP,
  farmyard: WAY_TOP,
  forecourt: PAVING_TOP,
};

/** What each kind of lot paving is drawn as (`paving-look.ts`). */
export const LOT_PAVING_KINDS: Readonly<Record<LotPaving['kind'], PavingKind>> = {
  driveway: 'asphalt',
  path: 'gravel',
  forecourt: 'concrete',
  farmyard: 'earth',
};

/**
 * The tone each kind averages to when drawn (its look's color), which the road shoulder at its
 * mouth takes as a flat color (`road-markings.ts`), so the two meet in one tone.
 */
export const LOT_PAVING_COLORS: Readonly<Record<LotPaving['kind'], string>> = {
  driveway: PAVING_LOOKS[LOT_PAVING_KINDS.driveway].color,
  path: PAVING_LOOKS[LOT_PAVING_KINDS.path].color,
  forecourt: PAVING_LOOKS[LOT_PAVING_KINDS.forecourt].color,
  farmyard: PAVING_LOOKS[LOT_PAVING_KINDS.farmyard].color,
};

/** The slab of one paving strip. */
function stripPart(strip: LotPaving): Part {
  return {
    shape: 'box',
    size: [strip.width, LOT_PAVING_HEIGHT[strip.kind], strip.length],
    at: [strip.x, strip.y, strip.z],
    turn: strip.heading,
    color: LOT_PAVING_COLORS[strip.kind],
  };
}

/** One slab per paving strip of every lot. */
export function lotPavingParts(lots: readonly RoadsideLot[]): Part[] {
  return lots.flatMap((lot) => lot.paving.map(stripPart));
}

/** The drawn paving of every lot: one piece per strip, the outline and height of its slab. */
export function lotPaving(lots: readonly RoadsideLot[]): PavingPiece[] {
  return lots.flatMap((lot) =>
    lot.paving.map((strip) => pavingPieceOfPart(stripPart(strip), LOT_PAVING_KINDS[strip.kind])),
  );
}
