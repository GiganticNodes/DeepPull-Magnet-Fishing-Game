import type { PerClass } from './types.ts';

/**
 * Public per player counters a mission is verified against (PRD 8.17). The position in this
 * list is the counter kind the contract switches on.
 */
export const MISSION_COUNTERS = [
  'casts',
  'castsMidOrDeep',
  'lakesCast',
  'trips',
  'purchases',
  'exhibits',
] as const;

export type MissionCounter = (typeof MISSION_COUNTERS)[number];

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

/** Missions posted per day. */
export const MISSIONS_PER_DAY = 3;

/** Distance between the mission ids of one day. */
export const MISSION_ID_STEP = 2;

/** The id of the mission at `index` (0 to 2) of a day: `(day + 2 * index) mod 6`. */
export function missionIdFor(day: number, index: number): number {
  if (!Number.isInteger(day) || day < 0) {
    throw new RangeError(`Mission day ${day} is not a whole non negative number.`);
  }
  if (!Number.isInteger(index) || index < 0 || index >= MISSIONS_PER_DAY) {
    throw new RangeError(`Mission index ${index} is outside 0 to ${MISSIONS_PER_DAY - 1}.`);
  }
  return (day + MISSION_ID_STEP * index) % MISSIONS.length;
}

/** The three mission ids of a day: `d`, `d + 2`, and `d + 4` modulo 6, so two sets alternate. */
export function missionsForDay(day: number): readonly [number, number, number] {
  return [missionIdFor(day, 0), missionIdFor(day, 1), missionIdFor(day, 2)];
}
