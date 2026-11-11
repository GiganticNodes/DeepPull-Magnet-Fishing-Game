import type { PerClass } from './types.ts';

/** Public per player counter a mission is verified against (PRD 8.17). */
export type MissionCounter =
  'casts' | 'castsMidOrDeep' | 'lakesCast' | 'trips' | 'purchases' | 'exhibits';

export interface Mission {
  readonly id: number;
  readonly title: string;
  readonly counter: MissionCounter;
  /** Progress needed within one UTC day. */
  readonly target: number;
}

export const MISSIONS: readonly Mission[] = [
  { id: 0, title: 'Make 20 casts', counter: 'casts', target: 20 },
  { id: 1, title: 'Make 10 casts in the Mid or Deep zone', counter: 'castsMidOrDeep', target: 10 },
  { id: 2, title: 'Cast in two different lakes', counter: 'lakesCast', target: 2 },
  { id: 3, title: 'Complete 3 round trips to a lake and back', counter: 'trips', target: 3 },
  { id: 4, title: 'Finalize one purchase other than fuel', counter: 'purchases', target: 1 },
  { id: 5, title: 'Register one find at the museum', counter: 'exhibits', target: 1 },
];

/** Missions are posted per UTC day: `day = floor(timestamp / MISSION_DAY_SECONDS)`. */
export const MISSION_DAY_SECONDS = 24 * 60 * 60;

/** Coins a claimed mission adds, by the player's highest vehicle class at claim time. */
export const MISSION_REWARD_BY_CLASS: PerClass<number> = [100, 300, 900, 2_000];

/** The three mission ids of a day: `d`, `d + 2`, and `d + 4` modulo 6, so two sets alternate. */
export function missionsForDay(day: number): readonly [number, number, number] {
  if (!Number.isInteger(day) || day < 0) {
    throw new RangeError(`Mission day ${day} is not a whole non negative number.`);
  }
  const count = MISSIONS.length;
  return [day % count, (day + 2) % count, (day + 4) % count];
}
