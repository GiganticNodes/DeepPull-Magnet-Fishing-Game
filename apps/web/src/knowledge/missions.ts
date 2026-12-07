import {
  LAKE_IDS,
  MISSION_DAY_SECONDS,
  MISSIONS,
  MISSIONS_PER_DAY,
  TOOL_CLASSES,
  ZONE_IDS,
  missionIdFor,
  missionReward,
  type Mission,
  type MissionCounter,
  type ToolClass,
} from '@deeppull/game-data';

/**
 * Daily missions (PRD 8.17), worked out from public state the way `TownLogic` verifies them:
 * the progress of a counter is its value now minus its value in the snapshot the contract took
 * at the player's first action of the day.
 */

/** The public counters of a player a mission is measured with, as `getPlayer` returns them. */
export interface MissionCounters {
  readonly casts: number;
  /** Casts per zone: Shore, Mid, Deep. */
  readonly castsPerZone: readonly number[];
  /** Casts per lake; slot 0 is lake 1. */
  readonly castsPerLake: readonly number[];
  readonly trips: number;
  readonly purchases: number;
  readonly exhibits: number;
}

/** The counters at the first action of a day, as `daySnapshotOf` returns them. */
export interface DaySnapshot {
  readonly day: number;
  readonly casts: number;
  readonly castsMidOrDeep: number;
  readonly trips: number;
  readonly purchases: number;
  readonly exhibits: number;
  readonly castsPerLake: readonly number[];
}

/** The mission day of a chain time: whole UTC days since the Unix epoch. */
export function missionDay(nowSeconds: number): number {
  return Math.floor(nowSeconds / MISSION_DAY_SECONDS);
}

/** Seconds until the next mission day starts at 00:00 UTC. */
export function secondsUntilNextMissionDay(nowSeconds: number): number {
  return (missionDay(nowSeconds) + 1) * MISSION_DAY_SECONDS - nowSeconds;
}

/** Casts outside the Shore zone, like `DayCounters.castsMidOrDeep`. */
function castsMidOrDeep(counters: MissionCounters): number {
  return ZONE_IDS.slice(1).reduce<number>(
    (sum, zone) => sum + (counters.castsPerZone[zone] ?? 0),
    0,
  );
}

/** A counter can only rise; a profile read before the snapshot never shows negative progress. */
function rise(now: number, before: number): number {
  return Math.max(0, now - before);
}

/**
 * What the player did today for every kind of counter, as `TownLogic._progress` counts it.
 *
 * @param today The current mission day.
 * @returns Zero for every counter while the snapshot is of another day: the claim would take
 *   a fresh snapshot first and find no progress.
 */
export function missionProgress(
  counters: MissionCounters,
  snapshot: DaySnapshot,
  today: number,
): Record<MissionCounter, number> {
  if (snapshot.day !== today) {
    return { casts: 0, castsMidOrDeep: 0, lakesCast: 0, trips: 0, purchases: 0, exhibits: 0 };
  }
  const lakesCast = LAKE_IDS.filter(
    (_, slot) => (counters.castsPerLake[slot] ?? 0) > (snapshot.castsPerLake[slot] ?? 0),
  ).length;
  return {
    casts: rise(counters.casts, snapshot.casts),
    castsMidOrDeep: rise(castsMidOrDeep(counters), snapshot.castsMidOrDeep),
    lakesCast,
    trips: rise(counters.trips, snapshot.trips),
    purchases: rise(counters.purchases, snapshot.purchases),
    exhibits: rise(counters.exhibits, snapshot.exhibits),
  };
}

/**
 * The highest vehicle class the player owns, like `TownLogic._highestVehicle`: the highest class
 * with a magnet, and the starter car otherwise.
 *
 * @param magnetLevel Magnet level per class; 0 means the vehicle is not owned.
 */
export function highestVehicle(magnetLevel: readonly number[]): ToolClass {
  const owned = [...TOOL_CLASSES]
    .reverse()
    .find((vehicleClass) => vehicleClass > 1 && (magnetLevel[vehicleClass - 1] ?? 0) !== 0);
  return owned ?? 1;
}

/** One of the three missions of a day as the notice board shows it. */
export interface DailyMission {
  /** Position among the three missions of the day: the index `claimMission` takes. */
  readonly index: number;
  readonly mission: Mission;
  /** Progress today. It may run past the target. */
  readonly progress: number;
  readonly done: boolean;
  readonly claimed: boolean;
  /** Coins a claim adds now, by the highest owned vehicle. */
  readonly reward: number;
}

function missionById(id: number): Mission {
  const mission = MISSIONS.find((candidate) => candidate.id === id);
  if (mission === undefined) throw new RangeError(`Mission ${id} does not exist.`);
  return mission;
}

/**
 * The three missions of a day with the player's progress.
 *
 * @param claimedMask The claimed missions of the day from `missionClaimedOf`: bit `index`.
 * @param magnetLevel Magnet level per class, for the reward.
 */
export function dailyMissions(
  day: number,
  counters: MissionCounters,
  snapshot: DaySnapshot,
  claimedMask: number,
  magnetLevel: readonly number[],
): DailyMission[] {
  const progress = missionProgress(counters, snapshot, day);
  const vehicleClass = highestVehicle(magnetLevel);
  return Array.from({ length: MISSIONS_PER_DAY }, (_, index) => {
    const mission = missionById(missionIdFor(day, index));
    const reward = missionReward(mission.id, vehicleClass);
    const count = progress[mission.counter];
    return {
      index,
      mission,
      progress: count,
      done: count >= mission.target,
      claimed: (claimedMask & (1 << index)) !== 0,
      reward,
    };
  });
}
