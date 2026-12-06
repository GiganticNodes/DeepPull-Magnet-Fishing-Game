import type { LotPaving, RoadsideLot } from '../../systems/placement/roadside-lots.ts';
import { PAVING_TOP, WAY_TOP } from '../../systems/terrain/ground-layers.ts';
import type { Part } from '../town/kit.ts';

/**
 * The paving of the roadside lots as placeholder-free kit parts: thin slabs of concrete, gravel,
 * or packed earth on the graded ground, under the road surface where they meet it. Pure.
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

export const LOT_PAVING_COLORS: Readonly<Record<LotPaving['kind'], string>> = {
  driveway: '#6f6c66',
  path: '#a59d8d',
  forecourt: '#8f8c86',
  farmyard: '#7a6650',
};

/** One slab per paving strip of every lot. */
export function lotPavingParts(lots: readonly RoadsideLot[]): Part[] {
  return lots.flatMap((lot) =>
    lot.paving.map((strip): Part => ({
      shape: 'box',
      size: [strip.width, LOT_PAVING_HEIGHT[strip.kind], strip.length],
      at: [strip.x, strip.y, strip.z],
      turn: strip.heading,
      color: LOT_PAVING_COLORS[strip.kind],
    })),
  );
}
