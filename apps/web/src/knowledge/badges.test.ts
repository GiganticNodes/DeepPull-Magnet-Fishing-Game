import {
  BOMB_KIT_SKU,
  CAST_RESULT,
  CONTAINER_CONTENTS,
  LAKEBED_ENTRIES,
  contentCode,
  entryWordValue,
  lakebedEntryByCode,
  packOutcomeWord,
  skuOf,
  SKU_FAMILY,
  type CastResult,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { OwnRecord, OwnScan } from '../state/record-book.ts';
import { GAME_DAY_SECONDS } from '../systems/time-of-day/clock.ts';
import {
  WEATHER_BLEND_SECONDS,
  WEATHER_SLOT_SECONDS,
  weatherOfSlot,
} from '../systems/weather/weather.ts';
import {
  BADGE_IDS,
  badgesOf,
  bombKitSince,
  type BadgeId,
  type BadgeInput,
  type BadgeState,
} from './badges.ts';
import { scanWindow } from './signals.ts';

const HANDLE = `0x${'00'.repeat(32)}` as const;

function wordOf(code: number): bigint {
  const entry = lakebedEntryByCode(code);
  return packOutcomeWord({ code, grams: entry.grams, value: entryWordValue(entry) });
}

function record(
  id: number,
  code: number,
  overrides: Partial<OwnRecord> = {},
  result: CastResult = CAST_RESULT.caught,
): OwnRecord {
  const lifted = result === CAST_RESULT.caught || result === CAST_RESULT.hazard;
  return {
    id: BigInt(id),
    lakeId: 1,
    cell: 0,
    toolClass: 1,
    vehicleClass: 1,
    capacityGrams: 5_000,
    cargoEpoch: 0,
    timestamp: 1_000 + id,
    opened: false,
    exhibitState: 0,
    sold: false,
    result,
    hooked: true,
    outcome: lifted ? wordOf(code) : 0n,
    contentCode: 0,
    handles: { outcome: HANDLE, contentCode: HANDLE },
    ...overrides,
  };
}

/** `count` catches of `code`, with ids from `firstId` on. */
function catches(
  count: number,
  code: number,
  firstId = 0,
  overrides: Partial<OwnRecord> = {},
): OwnRecord[] {
  return Array.from({ length: count }, (_, index) => record(firstId + index, code, overrides));
}

function scan(
  id: number,
  centerCell: number,
  radius: number,
  signals: number[],
  timestamp: number,
): OwnScan {
  return { id: BigInt(id), lakeId: 1, centerCell, radius, timestamp, signals };
}

const BASE: BadgeInput = {
  records: [],
  scans: [],
  magnetLevel: [1, 0, 0, 0],
  castsPerLake: [0, 0, 0, 0],
  bombKitSince: undefined,
  wildlifeSeen: 0,
};

/** A chain time at noon on the in game clock: day. */
const NOON = GAME_DAY_SECONDS * 1_250_000 + 12 * 60;
/** A chain time at midnight on the in game clock: night. */
const MIDNIGHT = GAME_DAY_SECONDS * 1_250_000;

/** A chain time well inside a slot of the given weather. */
function timeOf(kind: 'clear' | 'rain'): number {
  for (let slot = 5_000_000; ; slot += 1) {
    if (weatherOfSlot(slot) === kind)
      return slot * WEATHER_SLOT_SECONDS + WEATHER_BLEND_SECONDS + 10;
  }
}

function badge(id: BadgeId, input: Partial<BadgeInput>): BadgeState {
  const found = badgesOf({ ...BASE, ...input }).find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`No badge ${id}.`);
  return found;
}

describe('badgesOf', () => {
  it('lists every badge of the journal in order', () => {
    const badges = badgesOf(BASE);
    expect(badges.map((candidate) => candidate.id)).toEqual(BADGE_IDS);
    expect(badges.map((candidate) => candidate.title)).toEqual([
      'First Pull',
      'Junk Collector',
      'Safe Cracker',
      'Heavy Lifter',
      'Crane Operator',
      'Lake Explorer',
      'Bomb Squad',
      'Legend Hunter',
      'Second Try',
      'Signal Reader',
      'Night Owl',
      'Rainmaker',
      'Archivist',
      'Naturalist',
    ]);
    expect(badges.some((candidate) => candidate.earned)).toBe(false);
    expect(badges.every((candidate) => candidate.condition.length > 0)).toBe(true);
  });

  describe('Night Owl', () => {
    it('needs a cast at night on the in game clock, whatever it brought up', () => {
      expect(badge('nightOwl', { records: [record(0, 16, { timestamp: NOON })] }).earned).toBe(
        false,
      );
      const empty = record(1, 0, { timestamp: MIDNIGHT }, CAST_RESULT.empty);
      expect(badge('nightOwl', { records: [empty] }).earned).toBe(true);
    });
  });

  describe('Rainmaker', () => {
    it('needs a cast while it rains on the weather schedule', () => {
      const dry = record(0, 16, { timestamp: timeOf('clear') });
      expect(badge('rainmaker', { records: [dry] }).earned).toBe(false);
      const wet = record(1, 0, { timestamp: timeOf('rain') }, CAST_RESULT.empty);
      expect(badge('rainmaker', { records: [dry, wet] }).earned).toBe(true);
    });
  });

  describe('Naturalist', () => {
    it('counts the species seen up to all twelve', () => {
      expect(badge('naturalist', { wildlifeSeen: 5 })).toMatchObject({
        earned: false,
        progress: { current: 5, target: 12 },
      });
      expect(badge('naturalist', { wildlifeSeen: 12 }).earned).toBe(true);
    });
  });

  describe('First Pull', () => {
    it('needs a Caught result, not an empty cast', () => {
      const empty = record(0, 0, {}, CAST_RESULT.empty);
      expect(badge('firstPull', { records: [empty] }).earned).toBe(false);
      expect(badge('firstPull', { records: [empty, record(1, 16)] }).earned).toBe(true);
    });

    it('is not earned by a lifted hazard', () => {
      const hazard = record(0, 58, {}, CAST_RESULT.hazard);
      expect(badge('firstPull', { records: [hazard] }).earned).toBe(false);
    });
  });

  describe('Junk Collector', () => {
    it('needs 50 Junk items', () => {
      expect(badge('junkCollector', { records: catches(49, 1) })).toMatchObject({
        earned: false,
        progress: { current: 49, target: 50 },
      });
      expect(badge('junkCollector', { records: catches(50, 2) })).toMatchObject({
        earned: true,
        progress: { current: 50, target: 50 },
      });
    });

    it('counts Junk items only, not other tiers or containers', () => {
      const records = [...catches(49, 1), record(49, 16), record(50, 49)];
      expect(badge('junkCollector', { records })).toMatchObject({
        earned: false,
        progress: { current: 49 },
      });
    });
  });

  describe('Safe Cracker', () => {
    it('needs 10 opened safes', () => {
      const opened = { opened: true, contentCode: 105 };
      const nine = [
        ...catches(5, 53, 0, opened),
        ...catches(3, 55, 5, opened),
        ...catches(1, 57, 8, opened),
      ];
      expect(badge('safeCracker', { records: nine })).toMatchObject({
        earned: false,
        progress: { current: 9, target: 10 },
      });
      expect(badge('safeCracker', { records: [...nine, record(9, 53, opened)] }).earned).toBe(true);
    });

    it('counts neither closed safes nor opened chests', () => {
      const records = [
        ...catches(9, 53, 0, { opened: true, contentCode: 105 }),
        record(9, 53),
        record(10, 54, { opened: true, contentCode: 105 }),
      ];
      expect(badge('safeCracker', { records })).toMatchObject({
        earned: false,
        progress: { current: 9 },
      });
    });
  });

  describe('Heavy Lifter', () => {
    it('needs a catch of 900 kg or more', () => {
      expect(badge('heavyLifter', { records: [record(0, 47)] }).earned).toBe(false);
      expect(badge('heavyLifter', { records: [record(0, 44)] }).earned).toBe(true);
      expect(badge('heavyLifter', { records: [record(0, 48)] }).earned).toBe(true);
    });

    it('is not earned by an object that stayed stuck', () => {
      const stuck = record(0, 0, {}, CAST_RESULT.stuckImmovable);
      expect(badge('heavyLifter', { records: [stuck] }).earned).toBe(false);
    });
  });

  describe('Crane Operator', () => {
    it('needs the crane truck', () => {
      expect(badge('craneOperator', { magnetLevel: [3, 3, 3, 0] }).earned).toBe(false);
      expect(badge('craneOperator', { magnetLevel: [3, 3, 3, 1] }).earned).toBe(true);
    });
  });

  describe('Lake Explorer', () => {
    it('needs a cast in all four lakes', () => {
      expect(badge('lakeExplorer', { castsPerLake: [5, 2, 1, 0] })).toMatchObject({
        earned: false,
        progress: { current: 3, target: 4 },
      });
      expect(badge('lakeExplorer', { castsPerLake: [5, 2, 1, 1] }).earned).toBe(true);
    });
  });

  describe('Bomb Squad', () => {
    const hazards = (count: number, from: number): OwnRecord[] =>
      Array.from({ length: count }, (_, index) =>
        record(index, 58, { timestamp: from + index }, CAST_RESULT.hazard),
      );

    it('needs 5 hazards lifted with the Bomb Disposal Kit', () => {
      expect(badge('bombSquad', { records: hazards(4, 2_000), bombKitSince: 2_000 })).toMatchObject(
        { earned: false, progress: { current: 4, target: 5 } },
      );
      expect(badge('bombSquad', { records: hazards(5, 2_000), bombKitSince: 2_000 }).earned).toBe(
        true,
      );
    });

    it('counts no hazard lifted before the kit was bought', () => {
      expect(badge('bombSquad', { records: hazards(5, 1_000), bombKitSince: 1_003 })).toMatchObject(
        { earned: false, progress: { current: 2 } },
      );
    });

    it('counts nothing without the kit', () => {
      expect(badge('bombSquad', { records: hazards(6, 1_000) })).toMatchObject({
        earned: false,
        progress: { current: 0 },
      });
    });
  });

  describe('Legend Hunter', () => {
    it('is earned by a Legendary item', () => {
      expect(badge('legendHunter', { records: [record(0, 44)] }).earned).toBe(false);
      expect(badge('legendHunter', { records: [record(0, 45)] }).earned).toBe(true);
    });

    it('is earned by a Legendary content, not by a closed container', () => {
      const crown = contentCode(5, 0);
      expect(badge('legendHunter', { records: [record(0, 57)] }).earned).toBe(false);
      expect(
        badge('legendHunter', { records: [record(0, 57, { opened: true, contentCode: crown })] })
          .earned,
      ).toBe(true);
      expect(
        badge('legendHunter', {
          records: [record(0, 57, { opened: true, contentCode: contentCode(4, 3) })],
        }).earned,
      ).toBe(false);
    });
  });

  describe('Second Try', () => {
    it('is earned by a catch where the previous own cast was stuck', () => {
      const records = [
        record(0, 0, { cell: 7 }, CAST_RESULT.stuckAlmost),
        record(1, 16, { cell: 7 }),
      ];
      expect(badge('secondTry', { records }).earned).toBe(true);
    });

    it('needs the stuck cast to be the previous one at that cell', () => {
      const records = [
        record(0, 0, { cell: 7 }, CAST_RESULT.stuckHeavy),
        record(1, 0, { cell: 7 }, CAST_RESULT.empty),
        record(2, 16, { cell: 7 }),
      ];
      expect(badge('secondTry', { records }).earned).toBe(false);
    });

    it('looks past drifters to the object of the cell (ADR 0015)', () => {
      const records = [
        record(0, 0, { cell: 7 }, CAST_RESULT.stuckAlmost),
        record(1, 0, { cell: 7, hooked: false }, CAST_RESULT.empty),
        record(2, 16, { cell: 7 }),
      ];
      expect(badge('secondTry', { records }).earned).toBe(true);
    });

    it('is not earned by a drifter, nor after a drifter that stuck', () => {
      const drifterCatch = [
        record(0, 0, { cell: 7 }, CAST_RESULT.stuckAlmost),
        record(1, 16, { cell: 7, hooked: false }),
      ];
      expect(badge('secondTry', { records: drifterCatch }).earned).toBe(false);
      const drifterStuck = [
        record(0, 0, { cell: 7, hooked: false }, CAST_RESULT.stuckAlmost),
        record(1, 16, { cell: 7 }),
      ];
      expect(badge('secondTry', { records: drifterStuck }).earned).toBe(false);
    });

    it('keeps cells of different lakes apart', () => {
      const records = [
        record(0, 0, { cell: 7, lakeId: 2 }, CAST_RESULT.stuckAlmost),
        record(1, 16, { cell: 7, lakeId: 1 }),
      ];
      expect(badge('secondTry', { records }).earned).toBe(false);
    });

    it('is not earned by a catch before the stuck cast', () => {
      const records = [
        record(0, 16, { cell: 7 }),
        record(1, 0, { cell: 7 }, CAST_RESULT.stuckAlmost),
      ];
      expect(badge('secondTry', { records }).earned).toBe(false);
    });
  });

  describe('Signal Reader', () => {
    const center = 26;
    const window = scanWindow(center, 2);
    const valuable = scan(
      0,
      center,
      2,
      window.map(() => 2),
      1_000,
    );

    /** Catches at the first `count` cells of the window, after the scan. */
    const catchesInWindow = (count: number, from = 2_000): OwnRecord[] =>
      window
        .slice(0, count)
        .map((cell, index) => record(index, 16, { cell, timestamp: from + index }));

    it('needs 10 catches at cells an earlier scan read as Valuable', () => {
      expect(window).toHaveLength(25);
      expect(
        badge('signalReader', { scans: [valuable], records: catchesInWindow(9) }),
      ).toMatchObject({ earned: false, progress: { current: 9, target: 10 } });
      expect(
        badge('signalReader', { scans: [valuable], records: catchesInWindow(10) }).earned,
      ).toBe(true);
    });

    it('counts no drifter: the signal read the object lying in the cell (ADR 0015)', () => {
      const drifters = catchesInWindow(10).map((own) => ({ ...own, hooked: false }));
      expect(badge('signalReader', { scans: [valuable], records: drifters })).toMatchObject({
        earned: false,
        progress: { current: 0 },
      });
    });

    it('counts no catch made before the scan', () => {
      expect(
        badge('signalReader', { scans: [valuable], records: catchesInWindow(10, 500) }),
      ).toMatchObject({ earned: false, progress: { current: 0 } });
    });

    it('counts no catch at a cell that read Metal or Nothing', () => {
      const metal = scan(
        0,
        center,
        2,
        window.map((_, index) => (index < 5 ? 1 : index < 8 ? 0 : 2)),
        1_000,
      );
      expect(badge('signalReader', { scans: [metal], records: catchesInWindow(10) })).toMatchObject(
        {
          progress: { current: 2 },
        },
      );
    });

    it('counts no catch in another lake', () => {
      const elsewhere = catchesInWindow(10).map((caught) => ({ ...caught, lakeId: 2 as const }));
      expect(badge('signalReader', { scans: [valuable], records: elsewhere })).toMatchObject({
        progress: { current: 0 },
      });
    });

    it('reads the latest scan of a cell before the cast', () => {
      const nothing = scan(
        1,
        center,
        2,
        window.map(() => 0),
        1_500,
      );
      expect(
        badge('signalReader', { scans: [valuable, nothing], records: catchesInWindow(10) }),
      ).toMatchObject({ progress: { current: 0 } });
    });

    it('counts one catch per reading: a later cast at the cell uses it up', () => {
      const cell = window[0] ?? 0;
      const records = [
        record(0, 16, { cell, timestamp: 2_000 }),
        record(1, 16, { cell, timestamp: 3_000 }),
        record(2, 0, { cell: window[1] ?? 0, timestamp: 2_100 }, CAST_RESULT.empty),
        record(3, 16, { cell: window[1] ?? 0, timestamp: 3_100 }),
      ];
      expect(badge('signalReader', { scans: [valuable], records })).toMatchObject({
        progress: { current: 1 },
      });
    });
  });

  describe('Archivist', () => {
    /** One find of every journal entry: each lakebed entry, and 24 opened chests. */
    function everything(): OwnRecord[] {
      const lakebed = LAKEBED_ENTRIES.map((entry, index) =>
        record(
          index,
          entry.code,
          {},
          entry.kind === 'hazard' ? CAST_RESULT.hazard : CAST_RESULT.caught,
        ),
      );
      const contents = CONTAINER_CONTENTS.map((content, index) =>
        record(LAKEBED_ENTRIES.length + index, 50, { opened: true, contentCode: content.code }),
      );
      return [...lakebed, ...contents];
    }

    it('needs every journal entry', () => {
      const all = everything();
      expect(badge('archivist', { records: all })).toMatchObject({
        earned: true,
        progress: { current: 124, target: 124 },
      });
      const missingOne = all.filter((candidate) => candidate.contentCode !== contentCode(5, 3));
      expect(badge('archivist', { records: missingOne })).toMatchObject({
        earned: false,
        progress: { current: 123 },
      });
    });
  });
});

describe('bombKitSince', () => {
  const kit = (purchaseId: bigint, time: number) => ({
    args: { purchaseId, sku: BOMB_KIT_SKU },
    time,
  });
  const done = (purchaseId: bigint, success: boolean, time: number) => ({
    args: { purchaseId, success },
    time,
  });

  it('is the time of the successful finalization of the kit purchase', () => {
    expect(bombKitSince([kit(3n, 1_000)], [done(3n, true, 1_020)])).toBe(1_020);
  });

  it('ignores a failed attempt and finds the later successful one', () => {
    expect(
      bombKitSince(
        [kit(3n, 1_000), kit(4n, 2_000)],
        [done(3n, false, 1_020), done(4n, true, 2_020)],
      ),
    ).toBe(2_020);
  });

  it('ignores other purchases and requests that are not finalized yet', () => {
    const magnet = { args: { purchaseId: 1n, sku: skuOf(SKU_FAMILY.magnet, 2) }, time: 500 };
    expect(bombKitSince([magnet, kit(2n, 1_000)], [done(1n, true, 520)])).toBeUndefined();
  });
});
