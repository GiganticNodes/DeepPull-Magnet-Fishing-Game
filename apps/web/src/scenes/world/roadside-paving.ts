import type { LotPaving, RoadsideLot } from '../../systems/placement/roadside-lots.ts';
import type { Part } from '../town/kit.ts';

/**
 * The paving of the roadside lots as placeholder-free kit parts: thin slabs of concrete, gravel,
 * or packed earth on the graded ground, under the road surface where they meet it. Pure.
 */

/** Thickness of a paving slab above the ground: under the road, over the grass. */
export const LOT_PAVING_HEIGHT = 0.03;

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
      size: [strip.width, LOT_PAVING_HEIGHT, strip.length],
      at: [strip.x, strip.y, strip.z],
      turn: strip.heading,
      color: LOT_PAVING_COLORS[strip.kind],
    })),
  );
}
