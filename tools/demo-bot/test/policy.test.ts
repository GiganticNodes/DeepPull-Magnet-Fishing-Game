import { ZONE_CELLS, castOutcome, reachableZones } from '@deeppull/economy-sim';
import {
  CAST_RESULT,
  HOOKED_RESULT_FLAG,
  CODE_RANGES,
  FUEL_PRICE_PER_UNIT,
  MIN_CAST_INTERVAL_SECONDS,
  cellZone,
  forClass,
  fuelSku,
  fuelUnits,
  isToolAllowed,
  magnetCapacityGrams,
  magnetSku,
  packOutcomeWord,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { Knowledge } from '../src/knowledge.ts';
import { BOT_ASSUMPTIONS, bestTool, chooseTrip, decide, pickCell } from '../src/policy.ts';
import { TARGET_PLANS, priceOf } from '../src/targets.ts';
import { NOW, player, secret, situation } from './fixtures.ts';

/**
 * The zone with the most expected coins among those the cable reaches from some shore cell
 * (ADR 0016): cable level 1 reaches Shore and Mid, level 2 every zone.
 */
function bestZone(lakeId: 1 | 2 | 3 | 4, capacityGrams: number, cableLevel: 1 | 2 | 3) {
  const zones = reachableZones(cableLevel);
  return zones.reduce((best, zone) =>
    castOutcome(lakeId, zone, capacityGrams).coins > castOutcome(lakeId, best, capacityGrams).coins
      ? zone
      : best,
  );
}

/** Every cell the cable reaches at a level, zone by zone. */
function reachableCells(cableLevel: 1 | 2 | 3): number[] {
  return reachableZones(cableLevel).flatMap((zone) => [...ZONE_CELLS[zone]]);
}

/** A player at a lake who has arrived. */
function atLake(lakeId: 1 | 2 | 3 | 4, overrides: Parameters<typeof player>[0] = {}) {
  return player({ location: lakeId, arrivalTime: NOW - 10, ...overrides });
}

/** A player with the pickup, the rope at level 3, and cable 2. */
const PICKUP_STAGE = {
  magnetLevel: [3, 1, 0, 0],
  cableLevel: 2,
} as const;

/** Knowledge that holds one caught container in the hold of a vehicle. */
function knowledgeWithContainer(recordId: bigint): Knowledge {
  const knowledge = new Knowledge();
  knowledge.learnCast({
    lakeId: 1,
    cell: 0,
    at: NOW - 100,
    recordId,
    vehicleClass: 1,
    capacityGrams: 2_000,
    result: CAST_RESULT.caught,
    outcomeWord: packOutcomeWord({ code: CODE_RANGES.container.first, grams: 1_000, value: 0 }),
  });
  return knowledge;
}

describe('decide: before play', () => {
  it('settles a pending purchase before anything else, also after the season', () => {
    const season = { start: NOW - 100, end: NOW - 1, paused: true };
    expect(decide(situation({ pendingPurchase: true, season }))).toEqual({
      kind: 'settlePurchase',
    });
  });

  it('stops when the season is over', () => {
    const season = { start: NOW - 100, end: NOW, paused: false };
    expect(decide(situation({ season }))).toEqual({ kind: 'seasonOver' });
  });

  it('waits for the start of the season', () => {
    const season = { start: NOW + 60, end: NOW + 600, paused: false };
    expect(decide(situation({ season }))).toEqual({
      kind: 'wait',
      until: NOW + 60,
      reason: 'seasonStart',
    });
  });

  it('registers a wallet that does not play yet', () => {
    expect(decide(situation({ player: undefined }))).toEqual({ kind: 'register' });
  });

  it('waits while the game is paused', () => {
    const season = { start: NOW - 100, end: NOW + 600, paused: true };
    expect(decide(situation({ season }))).toEqual({
      kind: 'wait',
      until: NOW + BOT_ASSUMPTIONS.pausePollSeconds,
      reason: 'paused',
    });
  });

  it('waits on the road until the arrival time', () => {
    const traveling = player({ location: 1, arrivalTime: NOW + 36 });
    expect(decide(situation({ player: traveling }))).toEqual({
      kind: 'wait',
      until: NOW + 36,
      reason: 'arrival',
    });
  });

  it('opens a caught container before it can be sold with its hold', () => {
    const decision = decide(
      situation({
        knowledge: knowledgeWithContainer(7n),
        secret: secret({ cargoGrams: [1_000n, 0n, 0n, 0n] }),
      }),
    );
    expect(decision).toEqual({ kind: 'open', recordId: 7n });
  });
});

describe('decide: in Town', () => {
  it('sells a hold with value, and a hold with weight only', () => {
    expect(decide(situation({ secret: secret({ cargoValue: [12n, 0n, 0n, 0n] }) }))).toEqual({
      kind: 'sell',
      vehicleClass: 1,
    });
    const pickup = player(PICKUP_STAGE);
    expect(
      decide(situation({ player: pickup, secret: secret({ cargoGrams: [0n, 4_000n, 0n, 0n] }) })),
    ).toEqual({ kind: 'sell', vehicleClass: 2 });
  });

  it('buys the next purchase of the plan once the coins cover it', () => {
    const ropePrice = BigInt(priceOf(magnetSku(1, 2)));
    expect(
      decide(situation({ plan: TARGET_PLANS.rope, secret: secret({ coins: ropePrice }) })),
    ).toEqual({
      kind: 'buy',
      sku: magnetSku(1, 2),
      quantity: 1,
    });
    const pickup = player(PICKUP_STAGE);
    const winchPrice = BigInt(priceOf(magnetSku(2, 2)));
    expect(decide(situation({ player: pickup, secret: secret({ coins: winchPrice }) }))).toEqual({
      kind: 'buy',
      sku: magnetSku(2, 2),
      quantity: 1,
    });
  });

  it('sets off for Village Pond with the starter car at the start', () => {
    expect(decide(situation({ plan: TARGET_PLANS.rope }))).toEqual({
      kind: 'travel',
      destination: 1,
      vehicleClass: 1,
    });
  });

  it('is done once the plan is bought and every hold is sold', () => {
    const roped = player({ magnetLevel: [3, 0, 0, 0], cableLevel: 2 });
    expect(decide(situation({ player: roped, plan: TARGET_PLANS.rope }))).toEqual({
      kind: 'done',
    });
    expect(
      decide(
        situation({
          player: roped,
          plan: TARGET_PLANS.rope,
          secret: secret({ cargoValue: [5n, 0n, 0n, 0n] }),
        }),
      ),
    ).toEqual({ kind: 'sell', vehicleClass: 1 });
  });

  it('fills the tank before a trip the fuel does not cover', () => {
    const pickup = player(PICKUP_STAGE);
    // A full tank of the pickup costs 600 coins; the next purchase is dearer.
    const coins = BigInt(200 * FUEL_PRICE_PER_UNIT);
    expect(decide(situation({ player: pickup, secret: secret({ coins }) }))).toEqual({
      kind: 'buy',
      sku: fuelSku(2),
      quantity: 200,
    });
    const fueled = player({ ...PICKUP_STAGE, fuel: [0, 200, 0, 0] });
    // Forest Lake holds light class 2 finds (ADR 0022): the level 1 winch magnet earns most there.
    expect(decide(situation({ player: fueled, secret: secret({ coins }) }))).toEqual({
      kind: 'travel',
      destination: 2,
      vehicleClass: 2,
    });
  });
});

describe('chooseTrip', () => {
  it('drives each vehicle to the lake where it earns most', () => {
    // Forest Lake holds light class 2 finds (ADR 0022), so the pickup earns most there from its
    // first winch magnet, and at level 3 every vehicle earns most at its own lake.
    expect(chooseTrip(player({ ...PICKUP_STAGE, fuel: [0, 200, 0, 0] }), 0n)).toEqual({
      lakeId: 2,
      vehicleClass: 2,
      fuelToBuy: 0,
    });
    const pickup = player({ magnetLevel: [3, 3, 0, 0], cableLevel: 2, fuel: [0, 200, 0, 0] });
    expect(chooseTrip(pickup, 0n)).toEqual({ lakeId: 2, vehicleClass: 2, fuelToBuy: 0 });
    const heavy = player({
      magnetLevel: [3, 3, 3, 0],
      cableLevel: 3,
      fuel: [0, 200, 600, 0],
    });
    expect(chooseTrip(heavy, 0n)).toMatchObject({ lakeId: 3, vehicleClass: 3 });
    const crane = player({
      magnetLevel: [3, 3, 3, 3],
      cableLevel: 3,
      fuel: [0, 200, 600, 1_600],
    });
    expect(chooseTrip(crane, 0n)).toMatchObject({ lakeId: 4, vehicleClass: 4 });
  });

  it('tops up only the round trip when a full tank is too dear', () => {
    const roundTrip = 2 * fuelUnits(0, 1, 2);
    const low = player({ ...PICKUP_STAGE, fuel: [0, 10, 0, 0] });
    expect(chooseTrip(low, BigInt(roundTrip * FUEL_PRICE_PER_UNIT))).toEqual({
      lakeId: 1,
      vehicleClass: 2,
      fuelToBuy: roundTrip - 10,
    });
  });

  it('falls back to the starter car when no fuel is affordable', () => {
    expect(chooseTrip(player(PICKUP_STAGE), 10n)).toMatchObject({ vehicleClass: 1, fuelToBuy: 0 });
  });

  it('never takes a vehicle where its road does not go', () => {
    const owners = [
      player({
        magnetLevel: [3, 3, 3, 0],
        cableLevel: 3,
        fuel: [0, 0, 600, 0],
      }),
      player({
        magnetLevel: [3, 3, 3, 1],
        cableLevel: 3,
        fuel: [0, 0, 0, 1_600],
      }),
    ];
    for (const owner of owners) {
      for (const coins of [0n, 10_000n]) {
        const trip = chooseTrip(owner, coins);
        expect(isToolAllowed(trip.lakeId, trip.vehicleClass)).toBe(true);
      }
    }
  });
});

describe('decide: at a lake', () => {
  it('calls the tow truck when the tank cannot cover the way back', () => {
    const stranded = atLake(2, { ...PICKUP_STAGE, vehicleClass: 2, fuel: [0, 5, 0, 0] });
    expect(decide(situation({ player: stranded }))).toEqual({ kind: 'tow' });
  });

  it('drives back once the plan is complete', () => {
    const done = atLake(1, { magnetLevel: [3, 0, 0, 0], cableLevel: 2 });
    expect(decide(situation({ player: done, plan: TARGET_PLANS.rope }))).toEqual({
      kind: 'travel',
      destination: 0,
      vehicleClass: 1,
    });
  });

  it('drives back once the hold reported Cargo Full', () => {
    const knowledge = new Knowledge();
    knowledge.learnCast({
      lakeId: 1,
      cell: 3,
      at: NOW - 30,
      recordId: 4n,
      vehicleClass: 1,
      capacityGrams: 2_000,
      result: CAST_RESULT.cargoFull,
      outcomeWord: 0n,
    });
    expect(decide(situation({ player: atLake(1), knowledge }))).toMatchObject({
      kind: 'travel',
      destination: 0,
    });
  });

  it('drives back once the hold pays for the next purchase', () => {
    const price = BigInt(priceOf(magnetSku(1, 2)));
    const rich = secret({ coins: 40n, cargoValue: [price - 40n, 0n, 0n, 0n] });
    expect(decide(situation({ player: atLake(1), secret: rich, plan: TARGET_PLANS.rope }))).toEqual(
      { kind: 'travel', destination: 0, vehicleClass: 1 },
    );
    const poor = secret({ coins: 40n, cargoValue: [price - 41n, 0n, 0n, 0n] });
    expect(
      decide(situation({ player: atLake(1), secret: poor, plan: TARGET_PLANS.rope })),
    ).toMatchObject({ kind: 'cast' });
  });

  it('casts the best zone the cable reaches with the rope from the starter car', () => {
    const decision = decide(situation({ player: atLake(1), plan: TARGET_PLANS.rope }));
    expect(decision).toMatchObject({ kind: 'cast', toolClass: 1 });
    if (decision.kind !== 'cast') return;
    expect(reachableZones(1)).toEqual([0, 1]);
    expect(cellZone(decision.cell)).toBe(bestZone(1, magnetCapacityGrams(1, 1), 1));

    const midReach = decide(
      situation({
        player: atLake(1, { magnetLevel: [3, 0, 0, 0], cableLevel: 2 }),
        plan: TARGET_PLANS.heavyTruck,
      }),
    );
    if (midReach.kind !== 'cast') throw new Error('Expected a cast.');
    expect(cellZone(midReach.cell)).toBe(bestZone(1, magnetCapacityGrams(1, 3), 2));
  });

  it('casts the winch of the vehicle it drives, and never a winch from the starter car', () => {
    const inPickup = atLake(2, { ...PICKUP_STAGE, vehicleClass: 2, fuel: [0, 170, 0, 0] });
    expect(decide(situation({ player: inPickup }))).toMatchObject({ kind: 'cast', toolClass: 2 });
    const inCar = atLake(2, { ...PICKUP_STAGE, vehicleClass: 1 });
    expect(decide(situation({ player: inCar }))).toMatchObject({ kind: 'cast', toolClass: 1 });
    expect(bestTool(player({ magnetLevel: [3, 3, 3, 1], vehicleClass: 4 }), 2)).toBe(1);
  });

  it('waits for the minimum interval of the tool', () => {
    const justCast = atLake(1, { lastCastAt: NOW - 5 });
    expect(decide(situation({ player: justCast }))).toEqual({
      kind: 'wait',
      until: NOW - 5 + forClass(MIN_CAST_INTERVAL_SECONDS, 1),
      reason: 'interval',
    });
    const ready = atLake(1, { lastCastAt: NOW - forClass(MIN_CAST_INTERVAL_SECONDS, 1) });
    expect(decide(situation({ player: ready }))).toMatchObject({ kind: 'cast' });
  });

  it('uses a treasure map in a private lake, never in the shared one', () => {
    const maps = secret({ maps: 1n });
    const decision = decide(situation({ player: atLake(1), secret: maps }));
    expect(decision).toMatchObject({ kind: 'useMap' });
    const quarry = atLake(4);
    expect(decide(situation({ player: quarry, secret: maps }))).toMatchObject({ kind: 'cast' });
  });

  it('casts the same cell again at once: cells have no cooldown (ADR 0015)', () => {
    const first = decide(situation({ player: atLake(1) }));
    expect(first).toMatchObject({ kind: 'cast' });
    const again = atLake(1, { lastCastAt: NOW - forClass(MIN_CAST_INTERVAL_SECONDS, 1) });
    expect(decide(situation({ player: again }))).toEqual(first);
  });

  it('drives home when every reachable cell holds something known to be too heavy', () => {
    const knowledge = new Knowledge();
    for (const cell of reachableCells(1)) {
      knowledge.learnCast({
        lakeId: 1,
        cell,
        at: NOW,
        recordId: 1n,
        vehicleClass: 1,
        capacityGrams: 2_000,
        result: CAST_RESULT.stuckImmovable + HOOKED_RESULT_FLAG,
        outcomeWord: 0n,
      });
    }
    expect(decide(situation({ player: atLake(1), knowledge }))).toMatchObject({
      kind: 'travel',
      destination: 0,
    });
  });

  it('drives back with the pickup once its hold pays for the next winch magnet level', () => {
    const pickup = atLake(1, {
      magnetLevel: [3, 1, 0, 0],
      cableLevel: 2,
      vehicleClass: 2,
      fuel: [0, 184, 0, 0],
    });
    const hold = secret({
      coins: BigInt(priceOf(magnetSku(2, 2))) - 50n,
      cargoValue: [0n, 50n, 0n, 0n],
    });
    expect(decide(situation({ player: pickup, secret: hold }))).toMatchObject({
      kind: 'travel',
      destination: 0,
      vehicleClass: 2,
    });
    expect(TARGET_PLANS.heavyTruck).toContain(magnetSku(2, 2));
  });
});

describe('pickCell', () => {
  const capacity = magnetCapacityGrams(1, 3);

  it('only picks cells the cable reaches', () => {
    for (const salt of [0, 1, 5, 99]) {
      const pick = pickCell(1, capacity, 1, new Knowledge().lake(1), salt);
      if (pick.kind !== 'cell') throw new Error('Expected a cell.');
      expect(reachableZones(1)).toContain(cellZone(pick.cell));
      expect(cellZone(pick.cell)).toBe(bestZone(1, capacity, 1));
    }
  });

  it('spreads wallets over equally good cells', () => {
    const lake = new Knowledge().lake(1);
    const first = pickCell(1, capacity, 1, lake, 0);
    const second = pickCell(1, capacity, 1, lake, 1);
    expect(first).not.toEqual(second);
  });

  it('skips cells known to hold something too heavy, never a cell just cast', () => {
    const knowledge = new Knowledge();
    const [heavy, next] = ZONE_CELLS[bestZone(1, capacity, 1)];
    if (heavy === undefined || next === undefined) throw new Error('No cells.');
    knowledge.learnCast({
      lakeId: 1,
      cell: heavy,
      at: NOW,
      recordId: 1n,
      vehicleClass: 1,
      capacityGrams: capacity,
      result: CAST_RESULT.stuckHeavy + HOOKED_RESULT_FLAG,
      outcomeWord: 0n,
    });
    expect(pickCell(1, capacity, 1, knowledge.lake(1), 0)).toEqual({
      kind: 'cell',
      cell: next,
    });
  });

  it('comes back first to a stuck object the tool now lifts, and to a treasure', () => {
    const knowledge = new Knowledge();
    const stuckCell = ZONE_CELLS[0][40] ?? 0;
    knowledge.learnCast({
      lakeId: 1,
      cell: stuckCell,
      at: NOW,
      recordId: 1n,
      vehicleClass: 1,
      capacityGrams: magnetCapacityGrams(1, 2),
      result: CAST_RESULT.stuckAlmost + HOOKED_RESULT_FLAG,
      outcomeWord: 0n,
    });
    // Almost with 3.5 kg means at most 7 kg: the 5 kg rope is not enough, the 10 kg winch is.
    expect(pickCell(1, capacity, 1, knowledge.lake(1), 0)).not.toEqual({
      kind: 'cell',
      cell: stuckCell,
    });
    expect(pickCell(1, magnetCapacityGrams(2, 1), 1, knowledge.lake(1), 0)).toEqual({
      kind: 'cell',
      cell: stuckCell,
    });

    const treasure = new Knowledge();
    const deepCell = ZONE_CELLS[2][3] ?? 0;
    treasure.mapPlaced(1, deepCell);
    expect(pickCell(1, capacity, 3, treasure.lake(1), 0)).toEqual({
      kind: 'cell',
      cell: deepCell,
    });
  });

  it('picks nothing once every reachable cell is known to be too heavy', () => {
    const knowledge = new Knowledge();
    for (const cell of reachableCells(1)) {
      knowledge.learnCast({
        lakeId: 1,
        cell,
        at: NOW,
        recordId: 1n,
        vehicleClass: 1,
        capacityGrams: capacity,
        result: CAST_RESULT.stuckImmovable + HOOKED_RESULT_FLAG,
        outcomeWord: 0n,
      });
    }
    expect(pickCell(1, capacity, 1, knowledge.lake(1), 0)).toEqual({ kind: 'none' });
  });
});
