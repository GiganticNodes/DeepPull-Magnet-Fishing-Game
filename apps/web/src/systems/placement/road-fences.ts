import type { LakeId } from '@deeppull/game-data';

import {
  FENCED_STRETCHES,
  FENCE_PANEL_METERS,
  FENCE_SETBACK_METERS,
  GATE_EVERY,
  besideRoad,
  fenceLineOpen,
  fencePanelBetween,
  type FencePose,
} from '../terrain/furniture.ts';
import { accessClearance } from './world-access.ts';

/**
 * The fences along the roads as they stand in the world (presentation only, off chain): the fence
 * line of the fenced stretches (`fenceLinePanels` in `systems/terrain/furniture.ts`) opened at
 * every way in (`access.ts`): each driveway, footpath, forecourt, and farmyard of the roadside
 * lots, Town's paths and parking, and the junction mouths, as well as at the field gates, the
 * bridge, and the lake areas. A fence ends in a post on each side of an opening, a clear
 * `FENCE_OPENING_CLEARANCE_METERS` from the way in, and every run between two openings is split
 * into equal panels close to `FENCE_PANEL_METERS` long, so no rail ever sticks out past a post.
 * The scene draws these panels (`RoadFurniture`) and gives each one its collider (`RoadSolids`),
 * so the colliders follow the same openings. Pure and deterministic, built once.
 */

/** The posts either side of an opening stand this far from the way in, in meters. */
export const FENCE_OPENING_CLEARANCE_METERS = 0.5;
/** The fence line is tested in steps of this length along its road, in meters. */
export const FENCE_SAMPLE_METERS = 0.1;
/** A run of fence shorter than this between two openings is left out, in meters. */
export const MIN_FENCE_RUN_METERS = 1.5;

/** A stretch of fence along a road, in meters along it. */
export interface FenceRun {
  readonly from: number;
  readonly to: number;
}

/**
 * The runs of fence along a stretch from `from` to `to` meters, where `open(meters)` says the
 * fence line is open at a point: the longest stretches of closed samples, each at least
 * `MIN_FENCE_RUN_METERS` long.
 */
export function fenceRuns(from: number, to: number, open: (meters: number) => boolean): FenceRun[] {
  const runs: FenceRun[] = [];
  const steps = Math.round((to - from) / FENCE_SAMPLE_METERS);
  let start: number | undefined;
  let last = from;
  for (let step = 0; step <= steps; step += 1) {
    const meters = from + step * FENCE_SAMPLE_METERS;
    if (open(meters)) {
      if (start !== undefined && last - start >= MIN_FENCE_RUN_METERS) {
        runs.push({ from: start, to: last });
      }
      start = undefined;
      continue;
    }
    start ??= meters;
    last = meters;
  }
  if (start !== undefined && last - start >= MIN_FENCE_RUN_METERS)
    runs.push({ from: start, to: last });
  return runs;
}

/** The panels of a run: as many as keep each close to `FENCE_PANEL_METERS`, of equal length. */
export function runPanels(lakeId: LakeId, side: 1 | -1, run: FenceRun): FencePose[] {
  const count = Math.max(1, Math.round((run.to - run.from) / FENCE_PANEL_METERS));
  const step = (run.to - run.from) / count;
  return Array.from({ length: count }, (_, index) =>
    fencePanelBetween(lakeId, side, run.from + index * step, run.from + (index + 1) * step),
  );
}

/** True where the field gate of the fence line is: every `GATE_EVERY`-th panel is left out. */
function inGate(from: number, meters: number): boolean {
  const panel = Math.floor((meters - from) / FENCE_PANEL_METERS) + 1;
  return panel % GATE_EVERY === 0;
}

/** Room searched for ways in around a point of the fence line, in meters. */
const ACCESS_REACH_METERS = 4;

let panels: readonly FencePose[] | undefined;

/** Every fence panel along the roads, open at every way in. */
export function roadFencePanels(): readonly FencePose[] {
  if (panels !== undefined) return panels;
  const found: FencePose[] = [];
  for (const { lakeId, from, to, sides } of FENCED_STRETCHES) {
    // The line ends where its last whole panel ended.
    const end = from + Math.floor((to - from) / FENCE_PANEL_METERS) * FENCE_PANEL_METERS;
    for (const side of sides) {
      const open = (meters: number): boolean => {
        if (inGate(from, meters)) return true;
        const point = besideRoad(lakeId, meters, side, FENCE_SETBACK_METERS);
        if (fenceLineOpen(lakeId, meters, point.x, point.z)) return true;
        return (
          accessClearance(point.x, point.z, ACCESS_REACH_METERS) < FENCE_OPENING_CLEARANCE_METERS
        );
      };
      for (const run of fenceRuns(from, end, open)) found.push(...runPanels(lakeId, side, run));
    }
  }
  panels = found;
  return found;
}
