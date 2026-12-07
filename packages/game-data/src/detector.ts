import type { Level, PerLevel } from './types.ts';

/** One metal detector level (PRD 8.9). Levels are bought in order. */
export interface DetectorLevel {
  readonly level: Level;
  readonly name: string;
  /** Cells scanned on each side of the center cell: 1 is a 3 x 3 window, 2 is 5 x 5. */
  readonly radius: number;
  readonly maxCharges: number;
  /** Seconds until one charge comes back. */
  readonly rechargeSeconds: number;
  readonly price: number;
}

export const DETECTOR_LEVELS: PerLevel<DetectorLevel> = [
  {
    level: 1,
    name: 'Pinpointer',
    radius: 1,
    maxCharges: 2,
    rechargeSeconds: 1_800,
    price: 1_200,
  },
  {
    level: 2,
    name: 'Coil detector',
    radius: 2,
    maxCharges: 2,
    rechargeSeconds: 1_800,
    price: 4_500,
  },
  {
    level: 3,
    name: 'Deep seeker',
    radius: 2,
    maxCharges: 3,
    rechargeSeconds: 900,
    price: 18_000,
  },
];

/**
 * Signal a scan returns per cell (PRD 8.9). Metal is an ordinary item or a
 * hazard; valuable is a Rare or better item or any container.
 */
export const DETECTOR_SIGNAL = { nothing: 0, metal: 1, valuable: 2 } as const;
