import { describe, expect, it } from 'vitest';

import {
  COLLECTION_SIZE,
  COSMETIC_SLOT_BITS,
  COSMETIC_SLOTS,
  COSMETICS,
  DETECTOR_LEVELS,
  DETECTOR_SIGNAL,
  MISSION_REWARD_UNIT_BY_CLASS,
  MISSIONS,
  MUSEUM_CONTAINER_POINTS,
  MUSEUM_HAZARD_POINTS,
  completeCollectionPoints,
  missionReward,
  missionsForDay,
  museumEntryPoints,
} from '../src/index.ts';

describe('metal detector', () => {
  it('defines the three levels of PRD 8.9', () => {
    expect(
      DETECTOR_LEVELS.map((detector) => [
        detector.level,
        detector.name,
        detector.radius,
        detector.maxCharges,
        detector.rechargeSeconds,
        detector.price,
      ]),
    ).toEqual([
      [1, 'Pinpointer', 1, 2, 1_800, 1_200],
      [2, 'Coil detector', 2, 2, 1_800, 4_500],
      [3, 'Deep seeker', 2, 3, 900, 18_000],
    ]);
  });

  it('reports nothing, metal, or valuable as 0, 1, 2', () => {
    expect(DETECTOR_SIGNAL).toEqual({ nothing: 0, metal: 1, valuable: 2 });
  });
});

describe('daily missions', () => {
  it('defines the six missions of PRD 8.17', () => {
    expect(MISSIONS.map((mission) => [mission.id, mission.counter, mission.target])).toEqual([
      [0, 'casts', 20],
      [1, 'castsMidOrDeep', 10],
      [2, 'lakesCast', 2],
      [3, 'trips', 3],
      [4, 'purchases', 1],
      [5, 'exhibits', 1],
    ]);
  });

  it('offers missions d, d + 2, d + 4 modulo 6 on day d', () => {
    expect(missionsForDay(0)).toEqual([0, 2, 4]);
    expect(missionsForDay(1)).toEqual([1, 3, 5]);
    expect(missionsForDay(7)).toEqual([1, 3, 5]);
    expect(missionsForDay(20_500)).toEqual([4, 0, 2]);
  });

  it('rejects a day that is not a whole non negative number', () => {
    expect(() => missionsForDay(-1)).toThrow(RangeError);
    expect(() => missionsForDay(0.5)).toThrow(RangeError);
  });

  it('pays 50, 300, 900, 2,000 coins a reward unit by highest vehicle class', () => {
    expect(MISSION_REWARD_UNIT_BY_CLASS).toEqual([50, 300, 900, 2_000]);
  });

  it('weighs the missions 3, 2, 2, 3, 1, 1 units, so the starter car earns 50 to 150 coins', () => {
    expect(MISSIONS.map((mission) => mission.rewardUnits)).toEqual([3, 2, 2, 3, 1, 1]);
    expect(MISSIONS.map((mission) => missionReward(mission.id, 1))).toEqual([
      150, 100, 100, 150, 50, 50,
    ]);
    expect(missionReward(0, 4)).toBe(6_000);
    expect(missionReward(4, 2)).toBe(300);
  });

  it('rejects a mission that does not exist', () => {
    expect(() => missionReward(6, 1)).toThrow(RangeError);
  });
});

describe('museum', () => {
  it('scores direct items by tier', () => {
    expect([1, 12, 24, 34, 41, 45].map(museumEntryPoints)).toEqual([1, 2, 5, 15, 50, 200]);
  });

  it('scores container contents by tier', () => {
    expect([101, 105, 109, 113, 117, 121].map(museumEntryPoints)).toEqual([1, 2, 5, 15, 50, 200]);
  });

  it('scores the Torn Treasure Map as a Rare content', () => {
    expect(museumEntryPoints(116)).toBe(15);
  });

  it('scores every container and every hazard at 10 points', () => {
    expect(MUSEUM_CONTAINER_POINTS).toBe(10);
    expect(MUSEUM_HAZARD_POINTS).toBe(10);
    expect([49, 57, 58, 61].map(museumEntryPoints)).toEqual([10, 10, 10, 10]);
  });

  it('rejects a code that is not in the collection', () => {
    expect(() => museumEntryPoints(0)).toThrow(RangeError);
    expect(() => museumEntryPoints(62)).toThrow(RangeError);
    expect(() => museumEntryPoints(125)).toThrow(RangeError);
  });

  it('counts 85 collection entries', () => {
    expect(COLLECTION_SIZE).toBe(85);
  });

  it('scores a complete collection at 3,312 points before first discovery bonuses', () => {
    expect(completeCollectionPoints()).toBe(3_312);
  });
});

describe('cosmetics', () => {
  it('numbers the 30 cosmetics 1 to 30', () => {
    expect(COSMETICS.map((cosmetic) => cosmetic.id)).toEqual(
      Array.from({ length: 30 }, (_, index) => index + 1),
    );
  });

  it('prices hats, vests, and boots as in PRD 8.18', () => {
    expect(
      COSMETICS.slice(0, 6).map((cosmetic) => [cosmetic.category, cosmetic.name, cosmetic.price]),
    ).toEqual([
      ['hat', 'Bucket Hat', 1_500],
      ['hat', 'Hard Hat', 4_500],
      ['hat', 'Captain Hat', 15_000],
      ['vest', 'Fishing Vest', 2_400],
      ['vest', 'Hi-Vis Vest', 6_000],
      ['boots', 'Rubber Boots', 1_800],
    ]);
  });

  it('offers three paint finishes for each of the four vehicles', () => {
    const paints = COSMETICS.filter((cosmetic) => cosmetic.category === 'paint');
    expect(paints.map((paint) => [paint.id, paint.vehicleClass, paint.price])).toEqual([
      [7, 1, 3_000],
      [8, 1, 9_000],
      [9, 1, 24_000],
      [10, 2, 3_000],
      [11, 2, 9_000],
      [12, 2, 24_000],
      [13, 3, 3_000],
      [14, 3, 9_000],
      [15, 3, 24_000],
      [16, 4, 3_000],
      [17, 4, 9_000],
      [18, 4, 24_000],
    ]);
  });

  it('offers 8 stickers at 1,500 coins each with ids 19 to 26', () => {
    const stickers = COSMETICS.filter((cosmetic) => cosmetic.category === 'sticker');
    expect(stickers.map((sticker) => sticker.id)).toEqual([19, 20, 21, 22, 23, 24, 25, 26]);
    expect(new Set(stickers.map((sticker) => sticker.price))).toEqual(new Set([1_500]));
    expect(new Set(stickers.map((sticker) => sticker.name)).size).toBe(8);
  });

  it('names the stickers after the designs of the sticker sheet', () => {
    const stickers = COSMETICS.filter((cosmetic) => cosmetic.category === 'sticker');
    expect(stickers.map((sticker) => sticker.name)).toEqual([
      'Anchor Ring sticker',
      'Magnet Sparks sticker',
      'Rusty Key sticker',
      'Treasure Chest sticker',
      'Crane Hook sticker',
      'Lake Wave sticker',
      'Cheerful Duck sticker',
      'Gold Star Magnet sticker',
    ]);
  });

  it('prices the four magnet skins', () => {
    expect(
      COSMETICS.filter((cosmetic) => cosmetic.category === 'magnetSkin').map((skin) => [
        skin.id,
        skin.name,
        skin.price,
      ]),
    ).toEqual([
      [27, 'Rusty Gold', 12_000],
      [28, 'Neon', 18_000],
      [29, 'Diamond Plate', 30_000],
      [30, 'Golden Magnet', 75_000],
    ]);
  });

  it('numbers the equip slots: hat, vest, boots, four paints, four stickers, magnet skin', () => {
    expect(COSMETIC_SLOTS.map((slot) => [slot.slot, slot.category, slot.vehicleClass])).toEqual([
      [0, 'hat', undefined],
      [1, 'vest', undefined],
      [2, 'boots', undefined],
      [3, 'paint', 1],
      [4, 'paint', 2],
      [5, 'paint', 3],
      [6, 'paint', 4],
      [7, 'sticker', 1],
      [8, 'sticker', 2],
      [9, 'sticker', 3],
      [10, 'sticker', 4],
      [11, 'magnetSkin', undefined],
    ]);
  });

  it('packs every equip slot into one 64 bit word', () => {
    expect(COSMETIC_SLOT_BITS).toBe(5);
    expect(COSMETIC_SLOTS.length * COSMETIC_SLOT_BITS).toBeLessThanOrEqual(64);
    expect(Math.max(...COSMETICS.map((cosmetic) => cosmetic.id))).toBeLessThan(
      2 ** COSMETIC_SLOT_BITS,
    );
  });
});
