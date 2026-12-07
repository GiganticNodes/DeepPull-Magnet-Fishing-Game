import { MISSION_DAY_SECONDS, missionReward, missionsForDay } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  dailyMissions,
  highestVehicle,
  missionDay,
  missionProgress,
  secondsUntilNextMissionDay,
  type DaySnapshot,
  type MissionCounters,
} from './missions.ts';

const DAY = 20_403;
const NOON = DAY * MISSION_DAY_SECONDS + MISSION_DAY_SECONDS / 2;

/** The counters at the first action of the day. */
const SNAPSHOT: DaySnapshot = {
  day: DAY,
  casts: 40,
  castsMidOrDeep: 12,
  trips: 5,
  purchases: 3,
  exhibits: 2,
  castsPerLake: [30, 10, 0, 0],
};

/** The counters now: progress is the difference to the snapshot. */
const COUNTERS: MissionCounters = {
  casts: 52,
  // Shore 28, Mid 16, Deep 8: 24 casts outside the Shore zone, 12 of them today.
  castsPerZone: [28, 16, 8],
  castsPerLake: [36, 10, 6, 0],
  trips: 7,
  purchases: 4,
  exhibits: 2,
};

const STARTER_ONLY = [3, 0, 0, 0] as const;

describe('missionDay', () => {
  it('counts whole UTC days since the Unix epoch', () => {
    expect(missionDay(0)).toBe(0);
    expect(missionDay(MISSION_DAY_SECONDS - 1)).toBe(0);
    expect(missionDay(MISSION_DAY_SECONDS)).toBe(1);
    expect(missionDay(NOON)).toBe(DAY);
  });
});

describe('secondsUntilNextMissionDay', () => {
  it('counts down to 00:00 UTC', () => {
    expect(secondsUntilNextMissionDay(NOON)).toBe(MISSION_DAY_SECONDS / 2);
    expect(secondsUntilNextMissionDay(DAY * MISSION_DAY_SECONDS)).toBe(MISSION_DAY_SECONDS);
    expect(secondsUntilNextMissionDay((DAY + 1) * MISSION_DAY_SECONDS - 1)).toBe(1);
  });
});

describe('missionProgress', () => {
  it('is the difference of every counter to the snapshot of today', () => {
    expect(missionProgress(COUNTERS, SNAPSHOT, DAY)).toEqual({
      casts: 12,
      castsMidOrDeep: 12,
      lakesCast: 2,
      trips: 2,
      purchases: 1,
      exhibits: 0,
    });
  });

  it('counts the lakes whose casts rose, not the casts', () => {
    const oneLake = { ...COUNTERS, castsPerLake: [45, 10, 0, 0] };
    expect(missionProgress(oneLake, SNAPSHOT, DAY).lakesCast).toBe(1);
    const allLakes = { ...COUNTERS, castsPerLake: [31, 11, 1, 1] };
    expect(missionProgress(allLakes, SNAPSHOT, DAY).lakesCast).toBe(4);
  });

  it('counts the Mid and Deep zones but not the Shore', () => {
    const shoreOnly = { ...COUNTERS, castsPerZone: [40, 8, 4] };
    expect(missionProgress(shoreOnly, SNAPSHOT, DAY).castsMidOrDeep).toBe(0);
  });

  it('is zero for every counter while the snapshot is of another day', () => {
    // The contract takes a fresh snapshot at the claim: yesterday's progress is gone.
    const yesterday = { ...SNAPSHOT, day: DAY - 1 };
    expect(missionProgress(COUNTERS, yesterday, DAY)).toEqual({
      casts: 0,
      castsMidOrDeep: 0,
      lakesCast: 0,
      trips: 0,
      purchases: 0,
      exhibits: 0,
    });
    // A player who never acted has an empty snapshot of day 0.
    const never = { ...SNAPSHOT, day: 0 };
    expect(missionProgress(COUNTERS, never, DAY).casts).toBe(0);
  });

  it('never reads below zero when the profile is older than the snapshot', () => {
    const older = { ...COUNTERS, casts: 39, trips: 4 };
    const progress = missionProgress(older, SNAPSHOT, DAY);
    expect(progress.casts).toBe(0);
    expect(progress.trips).toBe(0);
  });
});

describe('highestVehicle', () => {
  it('is the highest class with a magnet, and the starter car without any', () => {
    expect(highestVehicle([3, 0, 0, 0])).toBe(1);
    expect(highestVehicle([3, 1, 0, 0])).toBe(2);
    expect(highestVehicle([3, 0, 2, 0])).toBe(3);
    expect(highestVehicle([1, 1, 1, 1])).toBe(4);
    expect(highestVehicle([0, 0, 0, 0])).toBe(1);
  });
});

describe('dailyMissions', () => {
  it('posts the three missions of the day in index order', () => {
    const missions = dailyMissions(DAY, COUNTERS, SNAPSHOT, 0, STARTER_ONLY);
    expect(missions.map((entry) => entry.index)).toEqual([0, 1, 2]);
    expect(missions.map((entry) => entry.mission.id)).toEqual([...missionsForDay(DAY)]);
  });

  it('alternates the two sets of missions from day to day', () => {
    const even = dailyMissions(0, COUNTERS, { ...SNAPSHOT, day: 0 }, 0, STARTER_ONLY);
    const odd = dailyMissions(1, COUNTERS, { ...SNAPSHOT, day: 1 }, 0, STARTER_ONLY);
    expect(even.map((entry) => entry.mission.id)).toEqual([0, 2, 4]);
    expect(odd.map((entry) => entry.mission.id)).toEqual([1, 3, 5]);
  });

  it('measures each mission against its own counter and target', () => {
    const even = { ...SNAPSHOT, day: 0 };
    const busy = { ...COUNTERS, casts: SNAPSHOT.casts + 20 };
    const [casts, lakes, purchase] = dailyMissions(0, busy, even, 0, STARTER_ONLY);
    expect(casts).toMatchObject({ progress: 20, done: true, claimed: false });
    expect(lakes).toMatchObject({ progress: 2, done: true });
    expect(purchase).toMatchObject({ progress: 1, done: true });

    const quiet = { ...busy, casts: SNAPSHOT.casts + 19, castsPerLake: [36, 10, 0, 0] };
    const [fewCasts, oneLake] = dailyMissions(0, quiet, even, 0, STARTER_ONLY);
    expect(fewCasts).toMatchObject({ progress: 19, done: false });
    expect(oneLake).toMatchObject({ progress: 1, done: false });
  });

  it('reads the claimed missions from the bits of the mask', () => {
    const missions = dailyMissions(DAY, COUNTERS, SNAPSHOT, 0b101, STARTER_ONLY);
    expect(missions.map((entry) => entry.claimed)).toEqual([true, false, true]);
  });

  it('pays the reward of the highest vehicle the player owns', () => {
    const missions = dailyMissions(DAY, COUNTERS, SNAPSHOT, 0, STARTER_ONLY);
    const reward = (magnetLevel: readonly number[]) =>
      dailyMissions(DAY, COUNTERS, SNAPSHOT, 0, magnetLevel).map((entry) => entry.reward);
    const expected = (vehicleClass: 1 | 2 | 3 | 4) =>
      missions.map((entry) => missionReward(entry.mission.id, vehicleClass));
    expect(reward(STARTER_ONLY)).toEqual(expected(1));
    expect(reward([3, 2, 0, 0])).toEqual(expected(2));
    expect(reward([3, 3, 1, 0])).toEqual(expected(3));
    expect(reward([3, 3, 3, 1])).toEqual(expected(4));
    // The starter car earns 50 to 150 coins a mission, by how much work the mission is.
    expect(reward(STARTER_ONLY).every((coins) => coins >= 50 && coins <= 150)).toBe(true);
  });
});
