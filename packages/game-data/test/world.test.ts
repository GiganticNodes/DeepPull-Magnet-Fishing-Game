import { describe, expect, it } from 'vitest';

import {
  CELL_COUNT,
  GRID_SIZE,
  LAKE_CLASS_WEIGHTS,
  LAKE_IDS,
  LAKES,
  LOCATIONS,
  PLAYER_CAP,
  ROLL_SLOTS,
  STARTING_COINS,
  VEHICLES,
  WEIGHT_DENOMINATOR,
  ZONE_CATEGORY_WEIGHTS,
  ZONE_TIER_WEIGHTS,
  ZONES,
  SHORE_CELLS,
  cableLevelToReach,
  cableReachSquared,
  cellDistanceSquared,
  cellIndex,
  cellRing,
  cellZone,
  isShoreCell,
  nearestShoreCell,
  reachableZones,
  shoreCellFacing,
  withinCableReach,
  zoneCableLevel,
  fuelUnits,
  isToolAllowed,
  roadMeters,
  toolMask,
  travelSeconds,
} from '../src/index.ts';

describe('lake grid', () => {
  it('is a 12 by 12 grid of 144 cells', () => {
    expect(GRID_SIZE).toBe(12);
    expect(CELL_COUNT).toBe(144);
  });

  it('indexes cells as y * 12 + x', () => {
    expect(cellIndex(0, 0)).toBe(0);
    expect(cellIndex(3, 2)).toBe(27);
    expect(cellIndex(11, 11)).toBe(143);
  });

  it('measures rings from the shoreline', () => {
    expect(cellRing(cellIndex(0, 0))).toBe(0);
    expect(cellRing(cellIndex(11, 3))).toBe(0);
    expect(cellRing(cellIndex(2, 9))).toBe(2);
    expect(cellRing(cellIndex(5, 6))).toBe(5);
  });

  it('splits the cells into 80 Shore, 48 Mid, 16 Deep', () => {
    const counts = [0, 0, 0];
    for (let cell = 0; cell < CELL_COUNT; cell += 1) {
      counts[cellZone(cell)] = (counts[cellZone(cell)] ?? 0) + 1;
    }
    expect(counts).toEqual([80, 48, 16]);
    expect(ZONES.map((zone) => zone.cellCount)).toEqual([80, 48, 16]);
  });

  it('rejects cells outside the grid', () => {
    expect(() => cellZone(144)).toThrow(RangeError);
    expect(() => cellZone(-1)).toThrow(RangeError);
    expect(() => cellZone(1.5)).toThrow(RangeError);
    expect(() => cellIndex(12, 0)).toThrow(RangeError);
    expect(() => cellIndex(0, -1)).toThrow(RangeError);
  });

  it('has no cell cooldown anymore (ADR 0015)', async () => {
    const data: Record<string, unknown> = await import('../src/index.ts');
    expect('CELL_COOLDOWN_SECONDS' in data).toBe(false);
  });
});

describe('cable reach (ADR 0016)', () => {
  const middleOfWestBank = cellIndex(0, 5);

  it('lists the 44 shore cells of the outer ring', () => {
    expect(SHORE_CELLS).toHaveLength(44);
    expect(SHORE_CELLS.every((cell) => cellRing(cell) === 0)).toBe(true);
    expect(isShoreCell(cellIndex(0, 0))).toBe(true);
    expect(isShoreCell(cellIndex(1, 1))).toBe(false);
    expect(isShoreCell(144)).toBe(false);
    expect(isShoreCell(-1)).toBe(false);
  });

  it('measures straight line distance between cell middles', () => {
    expect(cellDistanceSquared(cellIndex(0, 0), cellIndex(3, 4))).toBe(25);
    expect(cellDistanceSquared(cellIndex(5, 5), cellIndex(5, 5))).toBe(0);
    expect(cableReachSquared(1)).toBe(9);
    expect(cableReachSquared(3)).toBe(256);
  });

  it('reaches 3 cells with level 1 and 5 with level 2 from the shore cell cast from', () => {
    expect(withinCableReach(middleOfWestBank, cellIndex(3, 5), 1)).toBe(true);
    expect(withinCableReach(middleOfWestBank, cellIndex(4, 5), 1)).toBe(false);
    expect(withinCableReach(middleOfWestBank, cellIndex(2, 7), 1)).toBe(true);
    expect(withinCableReach(middleOfWestBank, cellIndex(3, 7), 1)).toBe(false);
    expect(withinCableReach(middleOfWestBank, cellIndex(5, 5), 2)).toBe(true);
    expect(withinCableReach(middleOfWestBank, cellIndex(6, 5), 2)).toBe(false);
  });

  it('never reaches the far bank with level 1, where the old ring rule allowed it', () => {
    expect(cellZone(cellIndex(11, 5))).toBe(0);
    expect(withinCableReach(middleOfWestBank, cellIndex(11, 5), 1)).toBe(false);
    expect(withinCableReach(middleOfWestBank, cellIndex(11, 5), 2)).toBe(false);
    expect(withinCableReach(middleOfWestBank, cellIndex(11, 5), 3)).toBe(true);
  });

  it('reaches every cell from every shore cell with level 3', () => {
    for (const anchor of SHORE_CELLS) {
      for (let cell = 0; cell < CELL_COUNT; cell += 1) {
        expect(withinCableReach(anchor, cell, 3)).toBe(true);
      }
    }
  });

  it('refuses an anchor that is not a shore cell', () => {
    expect(withinCableReach(cellIndex(1, 5), cellIndex(2, 5), 3)).toBe(false);
    expect(withinCableReach(cellIndex(5, 5), cellIndex(5, 5), 3)).toBe(false);
  });

  it('names the lowest cable level that reaches a cell', () => {
    expect(cableLevelToReach(middleOfWestBank, cellIndex(2, 5))).toBe(1);
    expect(cableLevelToReach(middleOfWestBank, cellIndex(5, 5))).toBe(2);
    expect(cableLevelToReach(middleOfWestBank, cellIndex(11, 0))).toBe(3);
    expect(cableLevelToReach(cellIndex(3, 3), cellIndex(3, 4))).toBeUndefined();
  });

  it('keeps zones as depth bands: Shore and Mid from level 1, Deep from level 2', () => {
    expect(ZONES.map((zone) => zoneCableLevel(zone.id))).toEqual([1, 1, 2]);
    expect(reachableZones(1)).toEqual([0, 1]);
    expect(reachableZones(2)).toEqual([0, 1, 2]);
    expect(reachableZones(3)).toEqual([0, 1, 2]);
    expect(reachableZones(1, [1, 3, 16])).toEqual([0]);
  });

  it('faces every cell from a shore cell as far away as its ring', () => {
    for (let cell = 0; cell < CELL_COUNT; cell += 1) {
      const anchor = shoreCellFacing(cell);
      expect(isShoreCell(anchor)).toBe(true);
      expect(cellDistanceSquared(anchor, cell)).toBe(cellRing(cell) ** 2);
    }
    expect(shoreCellFacing(cellIndex(4, 0))).toBe(cellIndex(4, 0));
  });

  it('anchors a point on or off the grid to the nearest shore cell', () => {
    expect(nearestShoreCell(-4, 5.5)).toBe(cellIndex(0, 5));
    expect(nearestShoreCell(6.2, 13)).toBe(cellIndex(6, 11));
    expect(nearestShoreCell(-3, -3)).toBe(cellIndex(0, 0));
    expect(nearestShoreCell(3.5, 4.5)).toBe(cellIndex(0, 4));
    expect(() => nearestShoreCell(Number.NaN, 0)).toThrow(RangeError);
  });
});

describe('locations', () => {
  it('places Town and the four lakes 0, 0.8, 1.5, 1.2, 2.5 km from Town', () => {
    expect(
      LOCATIONS.map((location) => [location.id, location.name, location.distanceMeters]),
    ).toEqual([
      [0, 'Town', 0],
      [1, 'Village Pond', 800],
      [2, 'Forest Lake', 1_500],
      [3, 'City River', 1_200],
      [4, 'Quarry Lake', 2_500],
    ]);
  });

  it('allows tool classes per lake as in PRD 5.1', () => {
    expect(LAKES.map((lake) => lake.toolClasses)).toEqual([
      [1, 2, 3],
      [1, 2],
      [1, 2, 3, 4],
      [1, 2, 3, 4],
    ]);
  });

  it('encodes the allowed classes as a bit mask with class 1 in bit 0', () => {
    expect(LAKE_IDS.map(toolMask)).toEqual([0b0111, 0b0011, 0b1111, 0b1111]);
  });

  it('answers whether a tool class is allowed at a lake', () => {
    expect(isToolAllowed(1, 4)).toBe(false);
    expect(isToolAllowed(2, 3)).toBe(false);
    expect(isToolAllowed(2, 2)).toBe(true);
    expect(isToolAllowed(3, 4)).toBe(true);
  });

  it('shares only Quarry Lake between players', () => {
    expect(LAKES.map((lake) => lake.shared)).toEqual([false, false, false, true]);
  });

  it('opens every location without a permit (ADR 0014)', () => {
    for (const location of LOCATIONS) expect(location).not.toHaveProperty('permitPrice');
  });
});

describe('travel', () => {
  it('adds the distances of both ends from Town', () => {
    expect(roadMeters(0, 4)).toBe(2_500);
    expect(roadMeters(1, 2)).toBe(2_300);
    expect(roadMeters(3, 3)).toBe(0);
  });

  it('takes 45 seconds per km, rounded down to whole seconds', () => {
    expect(travelSeconds(0, 1)).toBe(36);
    expect(travelSeconds(0, 2)).toBe(67);
    expect(travelSeconds(1, 2)).toBe(103);
    expect(travelSeconds(0, 4)).toBe(112);
  });

  it('charges 50, 150, 400 fuel for a Quarry round trip', () => {
    expect(([2, 3, 4] as const).map((vehicle) => 2 * fuelUnits(0, 4, vehicle))).toEqual([
      50, 150, 400,
    ]);
  });

  it('needs no fuel for the starter car', () => {
    expect(fuelUnits(0, 4, 1)).toBe(0);
  });

  it('gives every fuelled vehicle a 20 km range', () => {
    expect(
      VEHICLES.filter((vehicle) => vehicle.fuelPerKm > 0).map(
        (vehicle) => vehicle.tankUnits / vehicle.fuelPerKm,
      ),
    ).toEqual([20, 20, 20]);
  });
});

describe('authored odds', () => {
  it('uses weights over 256 and 65,536 roll slots', () => {
    expect(WEIGHT_DENOMINATOR).toBe(256);
    expect(ROLL_SLOTS).toBe(65_536);
  });

  it('matches the zone category weights of PRD 8.5', () => {
    expect(ZONE_CATEGORY_WEIGHTS).toEqual([
      { empty: 52, item: 170, container: 22, hazard: 12 },
      { empty: 46, item: 162, container: 34, hazard: 14 },
      { empty: 40, item: 152, container: 48, hazard: 16 },
    ]);
  });

  it('matches the zone tier weights of PRD 8.5', () => {
    expect(ZONE_TIER_WEIGHTS).toEqual([
      [100, 90, 44, 16, 5, 1],
      [76, 90, 56, 24, 8, 2],
      [56, 84, 66, 34, 12, 4],
    ]);
  });

  it('matches the lake class weights of PRD 8.5', () => {
    expect(LAKE_CLASS_WEIGHTS).toEqual([
      [200, 44, 12, 0],
      [144, 112, 0, 0],
      [48, 96, 72, 40],
      [16, 48, 104, 88],
    ]);
  });
});

describe('season rules', () => {
  it('starts every player with 50 coins in a season of at most 32 players', () => {
    expect(STARTING_COINS).toBe(50);
    expect(PLAYER_CAP).toBe(32);
  });
});
