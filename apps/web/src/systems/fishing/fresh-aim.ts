import { GRID_SIZE, cellRing } from '@deeppull/game-data';

import {
  aimAt,
  aimedCell,
  cellCenterPoint,
  clampAim,
  landingPoint,
  type Aim,
  type AimLimits,
  type AimSite,
} from './aim.ts';
import { cellInReach } from './cast-reach.ts';

/**
 * Fresh water for the marker (bug 51). While the player has not aimed by hand, the marker rests on
 * the nearest cell a throw can go to: on the grid and reached by the cable. A cell takes a new
 * throw right after a cast (ADR 0015), so the marker stays where the last cast went.
 *
 * Pure presentation: it only chooses where the marker rests. The contract checks every rule.
 */

/** The public facts that say whether a cell can take a throw. */
export interface WaterFacts {
  readonly cableLevel: number;
  /** The shore cell the angler casts from (ADR 0016). */
  readonly anchorCell: number;
}

/** True when a throw at `cell` stays on the grid and the cable reaches it from the anchor. */
export function cellOpen(cell: number, facts: WaterFacts): boolean {
  if (!Number.isInteger(cell) || cell < 0 || cell >= GRID_SIZE * GRID_SIZE) return false;
  return cellInReach(facts.anchorCell, cell, facts.cableLevel);
}

/**
 * The aim at the open cell nearest to where `from` lands, or undefined when no open cell can be
 * reached from the stance. Cells of the outer ring (against the bank) are taken only when no
 * other open cell is in reach, as the resting aim does.
 */
export function openAimNear(
  site: AimSite,
  limits: AimLimits,
  from: Aim,
  open: (cell: number) => boolean,
): Aim | undefined {
  const start = landingPoint(site, from);
  let best: Aim | undefined;
  let bestScore = Infinity;
  for (let cell = 0; cell < GRID_SIZE * GRID_SIZE; cell += 1) {
    if (!open(cell)) continue;
    const center = cellCenterPoint(site.frame, cell);
    const aim = clampAim(limits, aimAt(site, center));
    // The swing or the range may not reach the cell: then the aim lands elsewhere.
    if (aimedCell(site, aim) !== cell) continue;
    const away = Math.hypot(center.x - start.x, center.z - start.z);
    const score = cellRing(cell) === 0 ? away + 1_000 : away;
    if (score < bestScore) {
      best = aim;
      bestScore = score;
    }
  }
  return best;
}
