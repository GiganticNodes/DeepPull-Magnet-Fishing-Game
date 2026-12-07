import {
  DETECTOR_LEVELS,
  isLevel,
  withinCableReach,
  type DetectorLevel,
  type Lake,
} from '@deeppull/game-data';

import { scanWindow } from '../knowledge/signals.ts';

/**
 * The detector and the treasure maps at a lake (PRD 8.9 and 8.10). These mirror the public
 * rules of `scan` and `useTreasureMap` for the interface; the contract enforces them.
 */

/** The detector a player owns, by its public level. */
export function detectorOf(level: number): DetectorLevel | undefined {
  return isLevel(level) ? DETECTOR_LEVELS[level - 1] : undefined;
}

export type ScanState =
  | { readonly kind: 'none' }
  | { readonly kind: 'empty'; readonly detector: DetectorLevel; readonly nextChargeAt: number }
  | {
      readonly kind: 'ready';
      readonly detector: DetectorLevel;
      readonly charges: number;
      /** When the next charge arrives, 0 when the detector is full. */
      readonly nextChargeAt: number;
    };

/**
 * Whether the player can scan now.
 *
 * @param charges The charges `scanChargesOf` reports.
 * @param nextChargeAt The time of the next charge `scanChargesOf` reports.
 */
export function scanState(detectorLevel: number, charges: number, nextChargeAt: number): ScanState {
  const detector = detectorOf(detectorLevel);
  if (detector === undefined) return { kind: 'none' };
  return charges > 0
    ? { kind: 'ready', detector, charges, nextChargeAt }
    : { kind: 'empty', detector, nextChargeAt };
}

/** The cells a scan around `cell` would read with the owned detector. */
export function scanPreview(detectorLevel: number, cell: number | undefined): number[] {
  const detector = detectorOf(detectorLevel);
  return detector === undefined || cell === undefined ? [] : scanWindow(cell, detector.radius);
}

export type MapUse =
  | { readonly kind: 'none' }
  | { readonly kind: 'sharedLake' }
  | { readonly kind: 'pickCell' }
  | { readonly kind: 'outOfReach' }
  | { readonly kind: 'ready'; readonly maps: bigint };

/**
 * Whether a treasure map can be used at a cell: on a private lake, on a cell the cable reaches
 * from the shore cell the player stands at (`anchor`, ADR 0016), with at least one map in the
 * decrypted counter. Without a map the contract would spend
 * nothing, but the call would cost gas for nothing, so the interface does not offer it.
 */
export function mapUse(
  lake: Lake,
  mapCount: bigint | undefined,
  cell: number | undefined,
  cableLevel: number,
  anchor: number | undefined,
): MapUse {
  if (mapCount === undefined || mapCount === 0n) return { kind: 'none' };
  if (lake.shared) return { kind: 'sharedLake' };
  if (cell === undefined) return { kind: 'pickCell' };
  const cable = isLevel(cableLevel) ? cableLevel : 1;
  if (anchor === undefined || !withinCableReach(anchor, cell, cable)) return { kind: 'outOfReach' };
  return { kind: 'ready', maps: mapCount };
}
