import { CELL_COOLDOWN_SECONDS, GRID_SIZE, ZONES, cellRing, cellZone } from '@deeppull/game-data';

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

/**
 * Fresh water for the marker (bug 51). Every visit used to rest the aim on the same Shore cell,
 * the nearest one of the second ring; once that cell was cast (by this tab, or by another tab of
 * the same wallet) it stayed murky for `CELL_COOLDOWN_SECONDS`, and every throw from a fresh
 * visit was refused there. While the player has not aimed by hand, the marker moves to the
 * nearest cell a throw can go to: on the grid, reached by the cable, and not murky. The same
 * happens once a cast is over, since its own cell has just turned murky.
 *
 * Pure presentation: it only chooses where the marker rests. The contract checks every rule.
 */

/** The public facts that say whether a cell can take a throw now. */
export interface WaterFacts {
  /** When each cell was last cast, by anyone who shares its lakebed (chain seconds). */
  readonly cooldowns: ReadonlyMap<number, number>;
  readonly cableLevel: number;
  /** The chain time now, in seconds. */
  readonly now: number;
  /** The cell of the player's own cast that just went through: murky before the chain says so. */
  readonly castCell?: number | undefined;
}

/** True when a throw at `cell` meets neither the cable rule nor the murk of a recent cast. */
export function cellOpen(cell: number, facts: WaterFacts): boolean {
  if (!Number.isInteger(cell) || cell < 0 || cell >= GRID_SIZE * GRID_SIZE) return false;
  if (cell === facts.castCell) return false;
  if (ZONES[cellZone(cell)].cableLevel > facts.cableLevel) return false;
  const lastCastAt = facts.cooldowns.get(cell);
  return lastCastAt === undefined || facts.now >= lastCastAt + CELL_COOLDOWN_SECONDS;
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
