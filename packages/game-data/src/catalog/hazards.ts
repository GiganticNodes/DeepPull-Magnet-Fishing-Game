import { LAKE, type LakeId, type PerClass, type ToolClass } from '../types.ts';

/** Old ordnance. Lifting it costs coins, or pays a bounty with the Bomb Disposal Kit (PRD 8.11). */
export interface Hazard {
  readonly kind: 'hazard';
  /** Stable on chain code, 58 to 61. A code from 58 to 61 identifies a hazard (direct items follow from 62, ADR 0022). */
  readonly code: number;
  readonly name: string;
  readonly toolClass: ToolClass;
  readonly grams: number;
  readonly homeLakes: readonly LakeId[];
}

/** Coin penalty, or bounty with the Bomb Disposal Kit, by hazard class (PRD 9.5, ADR 0017). */
export const HAZARD_PENALTY_BY_CLASS: PerClass<number> = [50, 150, 400, 1_000];

const { forestLake: forest, cityRiver: river, quarryLake: quarry } = LAKE;

/** PRD section 10.2. No class 3 hazard exists, so a class 3 hazard slot resolves to Empty. */
export const HAZARDS: readonly Hazard[] = [
  { kind: 'hazard', code: 58, name: 'Old Grenade', toolClass: 1, grams: 600, homeLakes: [forest] },
  {
    kind: 'hazard',
    code: 59,
    name: 'Mortar Shell',
    toolClass: 1,
    grams: 4_000,
    homeLakes: [forest, quarry],
  },
  {
    kind: 'hazard',
    code: 60,
    name: 'Rusty Landmine',
    toolClass: 2,
    grams: 7_000,
    homeLakes: [quarry],
  },
  {
    kind: 'hazard',
    code: 61,
    name: 'Aerial Bomb',
    toolClass: 4,
    grams: 250_000,
    homeLakes: [river],
  },
];
