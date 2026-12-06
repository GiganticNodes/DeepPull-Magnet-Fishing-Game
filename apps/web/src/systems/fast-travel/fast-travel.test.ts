import { travelSeconds, type LocationId, type ToolClass } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { SpotFacts } from '../fishing/trip-here.ts';
import type { Traveler } from '../travel.ts';
import {
  FADE_MS,
  fastTravelBlockedLine,
  fastTravelLabel,
  fastTravelLine,
  fastTravelPlan,
  runFastTravel,
  type ChainSnapshot,
  type FastTravelHost,
  type FastTravelPhase,
  type FastTravelState,
  type TravelOutcome,
} from './fast-travel.ts';
import { travelPostById } from './travel-posts.ts';

function traveler(overrides: Partial<Traveler> = {}): Traveler {
  return {
    location: 0,
    vehicleClass: 1,
    lakePermits: 0b0001,
    magnetLevel: [1, 0, 0, 0],
    fuel: [100, 0, 0, 0],
    ...overrides,
  };
}

function chain(overrides: Partial<SpotFacts> = {}): SpotFacts {
  return { traveler: traveler(), arrivalTime: 0, now: 1_000, ended: false, ...overrides };
}

function state(overrides: Partial<FastTravelState> = {}): FastTravelState {
  return {
    marked: true,
    fishing: false,
    swimming: false,
    boarding: false,
    pending: false,
    worldTrip: false,
    driving: false,
    vehicleSpeed: 0,
    distance: 500,
    ...overrides,
  };
}

const POND = travelPostById('village-pond');
const TOWN = travelPostById('town');
const CAMP = travelPostById('forest-camp');

describe('what fast travel to a post does', () => {
  it('only moves the player to a post of the place the chain has it at, or on the road', () => {
    expect(fastTravelPlan(TOWN, chain(), state())).toEqual({ kind: 'move', post: TOWN });
    expect(fastTravelPlan(CAMP, chain(), state())).toEqual({ kind: 'move', post: CAMP });
    const atPond = chain({ traveler: traveler({ location: 1 }) });
    expect(fastTravelPlan(POND, atPond, state()).kind).toBe('move');
    expect(fastTravelPlan(CAMP, atPond, state()).kind).toBe('move');
  });

  it('sends the travel transaction for a post of another place, with its minimum time', () => {
    const plan = fastTravelPlan(POND, chain(), state());
    expect(plan).toEqual({
      kind: 'trip',
      post: POND,
      to: 1,
      vehicleClass: 1,
      seconds: travelSeconds(0, 1),
    });
    expect(fastTravelLabel(plan)).toBe(`Travel here (${travelSeconds(0, 1)} s)`);
    const home = fastTravelPlan(TOWN, chain({ traveler: traveler({ location: 1 }) }), state());
    expect(home).toMatchObject({ kind: 'trip', to: 0, seconds: travelSeconds(1, 0) });
  });

  it('keeps every rule of the contract: permit, vehicle, and fuel', () => {
    expect(fastTravelPlan(travelPostById('forest-lake'), chain(), state())).toMatchObject({
      kind: 'blocked',
      reason: 'permit',
    });
    const crane = traveler({
      vehicleClass: 4,
      lakePermits: 0b1111,
      magnetLevel: [1, 0, 0, 1],
      fuel: [100, 0, 0, 500],
    });
    expect(fastTravelPlan(POND, chain({ traveler: crane }), state())).toMatchObject({
      reason: 'vehicle',
    });
    const dry = traveler({ vehicleClass: 2, magnetLevel: [1, 1, 0, 0], fuel: [0, 0, 0, 0] });
    expect(fastTravelPlan(POND, chain({ traveler: dry }), state())).toMatchObject({
      reason: 'fuel',
    });
  });

  it('is refused while fishing, swimming, boarding, busy, traveling, or moving', () => {
    const cases: [Partial<FastTravelState>, string][] = [
      [{ marked: false }, 'unmarked'],
      [{ fishing: true }, 'fishing'],
      [{ swimming: true }, 'swimming'],
      [{ boarding: true }, 'boarding'],
      [{ pending: true }, 'pending'],
      [{ worldTrip: true }, 'traveling'],
      [{ driving: true, vehicleSpeed: 6 }, 'moving'],
      [{ driving: true, vehicleSpeed: -3 }, 'moving'],
      [{ distance: 1 }, 'here'],
    ];
    for (const [overrides, reason] of cases) {
      expect(fastTravelPlan(TOWN, chain(), state(overrides)), reason).toMatchObject({
        kind: 'blocked',
        reason,
      });
    }
    // A vehicle that stands still may travel.
    expect(fastTravelPlan(TOWN, chain(), state({ driving: true, vehicleSpeed: 0.4 })).kind).toBe(
      'move',
    );
    // A trip under way on chain blocks even a move on the road.
    const underWay = chain({ traveler: traveler({ location: 1 }), arrivalTime: 1_030 });
    expect(fastTravelPlan(CAMP, underWay, state())).toMatchObject({ reason: 'traveling' });
    // After the season, moves still work but no trip starts.
    expect(fastTravelPlan(POND, chain({ ended: true }), state())).toMatchObject({
      reason: 'ended',
    });
    expect(fastTravelPlan(CAMP, chain({ ended: true }), state()).kind).toBe('move');
  });

  it('says why in one short line, and what the dark screen shows', () => {
    expect(fastTravelBlockedLine('vehicle', 'Crane Truck')).toBe('Closed to the Crane Truck.');
    expect(fastTravelBlockedLine('moving', 'Car')).toBe('Stop the vehicle first.');
    expect(fastTravelLine('traveling', 'Village Pond', 42)).toBe('Travelling... 42 s');
    expect(fastTravelLine('traveling', 'Village Pond', 0)).toBe('Travelling...');
    expect(fastTravelLine('setting-off', 'Village Pond', undefined)).toBe(
      'Setting off for Village Pond',
    );
  });
});

/**
 * A chain and a world in memory. The location changes only through `travel`, which mines at
 * once and stores the arrival time as the contract does; the clock moves with the runner's
 * waits. Everything the runner does is logged.
 */
function fakeGame(options: { readonly start: LocationId; readonly travelFails?: boolean }) {
  const log: string[] = [];
  const phases: { phase: FastTravelPhase; now: number }[] = [];
  let ms = 1_000_000;
  const snapshot = { location: options.start, arrivalTime: 0 };
  let here: LocationId | undefined;
  let travels = 0;
  let moved = false;
  const now = () => Math.floor(ms / 1_000);
  const host: FastTravelHost = {
    sendTravel: (to: LocationId, vehicleClass: ToolClass): Promise<TravelOutcome> => {
      travels += 1;
      log.push(`travel ${to} ${vehicleClass}`);
      if (options.travelFails === true) {
        return Promise.resolve({ ok: false, message: 'Reverted.' });
      }
      snapshot.arrivalTime = now() + travelSeconds(snapshot.location, to);
      snapshot.location = to;
      return Promise.resolve({ ok: true });
    },
    refresh: () => Promise.resolve(),
    chain: (): ChainSnapshot => ({ ...snapshot, now: now() }),
    requestHere: (to) => {
      here = to;
      log.push(`here ${String(to)}`);
    },
    worldArrived: (to) => snapshot.location === to && now() >= snapshot.arrivalTime,
    moveTo: (post) => {
      moved = true;
      log.push(`move ${post.id}`);
      return Promise.resolve(true);
    },
    settle: () => Promise.resolve(true),
    setPhase: (phase) => {
      phases.push({ phase, now: now() });
    },
    wait: (wait) => {
      ms += wait;
      return Promise.resolve();
    },
    until: (check, timeoutMs, stepMs = 100) => {
      const end = ms + timeoutMs;
      while (ms <= end) {
        if (check()) return Promise.resolve(true);
        ms += stepMs;
      }
      return Promise.resolve(false);
    },
  };
  return {
    host,
    log,
    phases,
    snapshot,
    get here() {
      return here;
    },
    get travels() {
      return travels;
    },
    get moved() {
      return moved;
    },
    now,
  };
}

describe('fast travel exploit regressions', () => {
  it('changes the location only through one mined travel transaction', async () => {
    const game = fakeGame({ start: 0 });
    const plan = fastTravelPlan(POND, chain(), state());
    if (plan.kind !== 'trip') throw new Error('expected a trip');
    const outcome = await runFastTravel(plan, game.host);
    expect(outcome).toEqual({ ok: true });
    expect(game.travels).toBe(1);
    expect(game.log[0]).toBe('here 1');
    expect(game.log[1]).toBe('travel 1 1');
    expect(game.snapshot.location).toBe(1);
  });

  it('never shows the destination before the chain time passes the arrival time', async () => {
    const game = fakeGame({ start: 0 });
    const plan = fastTravelPlan(POND, chain(), state());
    if (plan.kind !== 'trip') throw new Error('expected a trip');
    await runFastTravel(plan, game.host);
    const traveling = game.phases.find((entry) => entry.phase === 'traveling');
    const arriving = game.phases.find((entry) => entry.phase === 'arriving');
    expect(traveling).toBeDefined();
    expect(arriving).toBeDefined();
    if (traveling === undefined || arriving === undefined) return;
    // The whole minimum travel time passed under the dark screen.
    expect(arriving.now).toBeGreaterThanOrEqual(game.snapshot.arrivalTime);
    expect(arriving.now - traveling.now).toBeGreaterThanOrEqual(travelSeconds(0, 1));
    expect(game.phases.at(-1)?.phase).toBe('idle');
  });

  it('moves the player only after the transaction is mined', async () => {
    const game = fakeGame({ start: 0 });
    const plan = fastTravelPlan(POND, chain(), state());
    if (plan.kind !== 'trip') throw new Error('expected a trip');
    await runFastTravel(plan, game.host);
    expect(game.log.indexOf('move village-pond')).toBeGreaterThan(game.log.indexOf('travel 1 1'));
  });

  it('leaves the player and the chain where they were when the transaction fails', async () => {
    const game = fakeGame({ start: 0, travelFails: true });
    const plan = fastTravelPlan(POND, chain(), state());
    if (plan.kind !== 'trip') throw new Error('expected a trip');
    const outcome = await runFastTravel(plan, game.host);
    expect(outcome).toEqual({ ok: false, message: 'Reverted.' });
    expect(game.moved).toBe(false);
    expect(game.snapshot.location).toBe(0);
    expect(game.here).toBeUndefined();
    expect(game.phases.map((entry) => entry.phase)).not.toContain('arriving');
    expect(game.phases.at(-1)?.phase).toBe('idle');
  });

  it('sends nothing for a move, and never changes the location', async () => {
    const game = fakeGame({ start: 1 });
    const plan = fastTravelPlan(CAMP, chain({ traveler: traveler({ location: 1 }) }), state());
    if (plan.kind !== 'move') throw new Error('expected a move');
    const started = game.now();
    await runFastTravel(plan, game.host);
    expect(game.travels).toBe(0);
    expect(game.snapshot.location).toBe(1);
    expect(game.log).toEqual(['move forest-camp']);
    // A move costs the fades only.
    expect(game.now() - started).toBeLessThanOrEqual(Math.ceil((2 * FADE_MS) / 1_000));
  });

  it('cannot start a second trip or a move while a trip is under way', () => {
    const underWay = chain({ traveler: traveler({ location: 1 }), arrivalTime: 1_036 });
    for (const post of [TOWN, POND, CAMP]) {
      expect(fastTravelPlan(post, underWay, state()).kind, post.id).toBe('blocked');
    }
  });
});
